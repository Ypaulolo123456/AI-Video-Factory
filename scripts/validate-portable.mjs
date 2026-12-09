import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const distribution = resolve(process.argv[2] ?? "dist/portable/AI Video Factory");
const evidence = resolve(process.argv[3] ?? "dist/portable-validation/" + randomUUID());
const original = join(evidence, "Instalação de teste");
const moved = join(evidence, "SSD portátil São João #1");
const system = join(process.env.SystemRoot, "System32");
const report = [];
let application;
let driveAlias;

const record = (check, details) => {
  report.push({ check, ...details });
  console.log(check, JSON.stringify(details));
};

function copy(source, destination) {
  execFileSync(join(system, "robocopy.exe"), [source, destination, "/E", "/MT:8", "/NFL", "/NDL", "/NJH", "/NJS", "/NP"],
    { windowsHide: true }).toString();
}

async function copyFolder(source, destination) {
  await mkdir(destination, { recursive: false });
  try { copy(source, destination); }
  catch (error) { if (!Number.isInteger(error.status) || error.status >= 8) throw error; }
}

async function until(label, read, milliseconds = 120000, interval = 300) {
  const deadline = Date.now() + milliseconds;
  let detail;
  while (Date.now() < deadline) {
    try {
      const result = await read();
      if (result) return result;
    } catch (error) { detail = error.message; }
    await wait(interval);
  }
  throw new Error("Timed out waiting for " + label + (detail ? " (" + detail + ")" : ""));
}

async function start(folder, debugging = true) {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  listener.close();
  await once(listener, "close");
  const executable = join(folder, "AI Video Factory.exe");
  const child = spawn(executable, debugging ? ["--remote-debugging-port=" + port, "--remote-debugging-address=127.0.0.1"] : [],
    { cwd: evidence, env: { ...process.env, PATH: system }, stdio: "ignore" });
  const finished = once(child, "exit");
  return { child, port, folder, finished };
}

async function targets(application) {
  const response = await fetch("http://127.0.0.1:" + application.port + "/json/list", { signal: AbortSignal.timeout(2000) });
  return response.json();
}

async function cdp(target, method, params) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("DevTools command timed out: " + method)), 120000);
      socket.onmessage = (event) => {
        const reply = JSON.parse(event.data);
        if (reply.id !== 1) return;
        clearTimeout(timeout);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result);
      };
      socket.send(JSON.stringify({ id: 1, method, params }));
    });
  } finally { socket.close(); }
}

async function evaluate(target, expression) {
  const result = await cdp(target, "Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "Browser evaluation failed.");
  return result.result?.value;
}

const studio = (instance) => until("Studio window", async () => (await targets(instance)).find((target) => target.url.startsWith("http://127.0.0.1:")));
const modal = (instance, title) => until(title, async () => (await targets(instance)).find((target) => target.title === title && target.url.endsWith("/dialog.html")));
const quote = JSON.stringify;

async function click(target, text) {
  assert(await evaluate(target, `[...document.querySelectorAll('button, a')].find(element => element.textContent.trim() === ${quote(text)})?.click(), [...document.querySelectorAll('button, a')].some(element => element.textContent.trim() === ${quote(text)})`), "Missing control: " + text);
}

async function status(target) {
  return evaluate(target, "window.avfDesktop.invoke('status')");
}

async function capture(target, filename) {
  const { data } = await cdp(target, "Page.captureScreenshot", { format: "png" });
  await writeFile(join(evidence, filename), Buffer.from(data, "base64"));
}

async function saveAndClose(instance, cancelFirst) {
  let target = await studio(instance);
  // Dispatch a real Chromium key event through the desktop renderer.
  await cdp(target, "Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  let confirmation = await modal(instance, "Salvar e sair");
  assert.match(await evaluate(confirmation, "document.body.innerText"), /Deseja salvar seu progresso/);
  if (cancelFirst) {
    await capture(confirmation, "save-and-exit.png");
    await click(confirmation, "Cancelar");
    target = await studio(instance);
    await status(target);
    void evaluate(target, "window.avfDesktop.invoke('exit')").catch(() => {});
    confirmation = await modal(instance, "Salvar e sair");
  }
  await click(confirmation, "Salvar e sair");
  const closing = await modal(instance, "AI Video Factory");
  assert.match(await evaluate(closing, "document.body.innerText"), /remoção segura do Windows/);
  await click(closing, "Fechar");
  assert.deepEqual(await instance.finished, [0, null]);
  const session = JSON.parse(await readFile(join(instance.folder, ".data", "portable-session.json"), "utf8"));
  assert.equal(session.state, "clean");
}

async function episode(folder) {
  const base = join(folder, ".data", "assets", "episodes");
  for (const name of await readdir(base)) {
    const document = JSON.parse(await readFile(join(base, name, "state.json"), "utf8"));
    if (document.input.topic === "render demo") return document;
  }
}

function workers(folder) {
  const script = "$p=$env:AVF_VALIDATION_PATH; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($p,[StringComparison]::OrdinalIgnoreCase) } | Select-Object -ExpandProperty ProcessId";
  return execFileSync(join(system, "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script],
    { windowsHide: true, encoding: "utf8", env: { ...process.env, AVF_VALIDATION_PATH: folder + "\\" } }).trim();
}

try {
  await mkdir(evidence, { recursive: true });
  await copyFolder(distribution, original);
  application = await start(original);
  let target = await studio(application);
  const started = await status(target);
  assert.match(await evaluate(target, "document.body.innerText"), /AI Video Factory/);
  assert.equal((await fetch("http://127.0.0.1:" + started.port + "/api/episodes/index")).status, 403);
  await click(target, "Portable System");
  target = await until("Portable System tab", async () => (await targets(application)).find((page) => page.url.endsWith("/portable-system")));
  await until("hardware panel", () => evaluate(target, "document.body.innerText.includes('Perfil ativo')"));
  await capture(target, "portable-system.png");
  record("A/C · packaged Studio with system-only PATH", {
    port: started.port, version: started.version, hardware: started.hardware.processor, profile: started.optimizer.profile,
    unauthenticatedHttp: 403,
  });

  const second = await start(original, false);
  const secondExit = await Promise.race([second.finished, wait(30000).then(() => null)]);
  assert.deepEqual(secondExit, [0, null]);
  assert.equal((await status(target)).port, started.port);
  record("G · same-data second instance", { secondExit: secondExit[0], firstStudioKeptRunning: true });

  await click(target, "Renderizar demonstração local");
  const active = await until("durable timeline and active render", async () => {
    const state = await episode(original);
    return state?.done.timeline && state.stats?.render?.startedAt && !state.done.render && state;
  }, 180000, 100);
  const timeline = active.done.timeline;
  assert(application.child.kill());
  await application.finished;
  await until("Windows process tree reclaimed after crash", () => !workers(original), 20000, 1000);
  record("E · interrupted real local render", { episode: active.id, timelineCheckpoint: timeline });

  application = await start(original);
  const recovery = await modal(application, "Recuperação de produção");
  assert.match(await evaluate(recovery, "document.body.innerText"), /timeline/);
  await capture(recovery, "recovery.png");
  await click(recovery, "Continuar");
  target = await studio(application);
  const recovered = await status(target);
  assert(recovered.jobs.some((job) => job.status === "interrupted"));
  const result = await evaluate(target, `fetch('/api/episodes/${active.id}/action', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({type:'resume'})}).then(response=>response.status)`);
  assert.equal(result, 200);
  const done = await until("resumed completed MP4", async () => {
    const state = await episode(original);
    return state?.done.render && state;
  }, 360000);
  assert.equal(done.done.timeline, timeline);
  const mp4 = resolve(original, done.render.path);
  const ffprobe = join(original, "tools", "ffmpeg", "bin", "ffprobe.exe");
  const media = JSON.parse(execFileSync(ffprobe, ["-v", "error", "-show_entries", "stream=codec_name,codec_type,width,height:format=duration", "-of", "json", mp4], { encoding: "utf8", windowsHide: true }));
  assert(media.streams.some((stream) => stream.codec_type === "video" && stream.width === 1920));
  assert(media.streams.some((stream) => stream.codec_type === "audio"));
  record("D/E · checkpoint resume preserved timeline and produced MP4", { episode: done.id, media, path: done.render.path });
  const backup = await evaluate(target, "window.avfDesktop.invoke('backup')");
  const backupData = JSON.parse(await readFile(backup, "utf8"));
  assert(backupData.files.some((file) => file.key.endsWith(".mp4")));
  record("Manual backup contains rendered media", { files: backupData.files.length, path: backup });

  await saveAndClose(application, true);
  await until("all portable processes closed", () => !workers(original), 20000, 1000);
  record("F · Escape, Cancel, Save and exit", { clean: true, ownedProcessesRemaining: 0 });

  await copyFolder(original, moved);
  for (const letter of ["P:", "Q:", "R:", "S:", "T:", "U:"]) {
    if (existsSync(letter + "\\")) continue;
    try {
      execFileSync(join(system, "subst.exe"), [letter, evidence], { windowsHide: true });
      driveAlias = letter;
      break;
    } catch { /* An unavailable drive does not block the directory relocation. */ }
  }
  application = await start(driveAlias ? join(driveAlias + "\\", basename(moved)) : moved);
  target = await studio(application);
  const relocated = await status(target);
  const videoStatus = await evaluate(target, `fetch('/api/episodes/${done.id}/video', { headers: {range:'bytes=0-1023'} }).then(response=>response.status)`);
  assert([200, 206].includes(videoStatus));
  assert.equal((await episode(moved)).done.render, done.done.render);
  record("B/D · persisted video opened from relocated path", { root: relocated.root, alternateDrive: driveAlias, port: relocated.port, videoStatus });
  await saveAndClose(application, false);
  await until("relocated processes closed", () => !workers(moved), 20000, 1000);
} catch (error) {
  record("Failure", { message: error.message, folder: application?.folder });
  if (application?.child.exitCode === null) application.child.kill();
  process.exitCode = 1;
} finally {
  if (driveAlias) {
    try { execFileSync(join(system, "subst.exe"), [driveAlias, "/D"], { windowsHide: true }); }
    catch (error) { record("Drive cleanup pending", { driveAlias, message: error.message }); }
  }
  await writeFile(join(evidence, "report.json"), JSON.stringify(report, null, 2));
}
