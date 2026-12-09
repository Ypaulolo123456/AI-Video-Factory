import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from "electron";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { lstat, mkdir, readdir } from "node:fs/promises";
import { once } from "node:events";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { completeRestore, createBackup, restore, stageRestore } from "./backups.mjs";
import { filesUnder, portablePaths, readJson, verifyDistribution, writeJson } from "./files.mjs";
import { HardwareProfiler, profiles, RuntimeOptimizer } from "./hardware.mjs";
import { readVault, secretNames, writeVault } from "./vault.mjs";

// The distribution is unpacked. Integrity checks must read ASAR files as
// ordinary bytes, including Electron's unused bundled default application.
process.noAsar = true;

const own = dirname(fileURLToPath(import.meta.url));
const startupPage = join(own, "progress.html");
const profiler = new HardwareProfiler();
const optimizer = new RuntimeOptimizer();
const defaults = { profile: "automatic", backupDays: 0 };
const secrets = new Set();
let paths;
let window;
let host;
let port;
let token;
let manifest;
let hardware;
let limits;
let settings;
let verified;
let credentials;
let previousRecovery;
let sessionState;
let startup = true;
let operation = false;
let confirming = false;
let exiting = false;
let allowClose = false;
let expectedStop = false;
let expiryTimer;

function clean(text) {
  let safe = String(text);
  for (const secret of secrets) safe = safe.replaceAll(secret, "[REDACTED]");
  return safe.replace(/([?&](?:key|token|api_key|access_token)=)[^&\s]+/gi, "$1[REDACTED]");
}

function log(event, text = "") {
  if (!paths) return;
  try { appendFileSync(join(paths.logs, "desktop.log"), new Date().toISOString() + " " + event + " " + clean(text) + "\n"); }
  catch { /* The drive may have been unplugged. */ }
}

function notify(message) {
  log("status", message);
  if (window && !window.isDestroyed()) window.webContents.send("avf:progress", message);
}

async function splash(message) {
  await window.loadFile(startupPage);
  notify(message);
}

function ask(options) {
  return new Promise((resolve, reject) => {
    const modal = new BrowserWindow({
      parent: window, modal: true, width: 610, height: 360, resizable: false, show: false,
      minimizable: false, maximizable: false, title: options.title, backgroundColor: "#101114",
      webPreferences: { preload: join(own, "preload.cjs"), sandbox: true, contextIsolation: true },
    });
    const respond = (event, response) => {
      if (event.sender !== modal.webContents || event.senderFrame !== modal.webContents.mainFrame ||
          !Number.isInteger(response) || response < 0 || response >= options.buttons.length) return;
      resolve({ response });
      modal.close();
    };
    ipcMain.on("avf:dialog-response", respond);
    modal.on("closed", () => {
      ipcMain.off("avf:dialog-response", respond);
      resolve({ response: options.cancelId ?? 0 });
    });
    modal.loadFile(join(own, "dialog.html")).then(() => {
      if (modal.isDestroyed()) return;
      modal.webContents.send("avf:dialog-data", options);
      modal.show();
    }, (error) => { reject(error); if (!modal.isDestroyed()) modal.close(); });
  });
}

const studioUrl = () => "http://127.0.0.1:" + port;
const settingsPath = () => join(paths.config, "system.json");
const sessionPath = () => join(paths.data, "portable-session.json");
const jobPath = () => join(paths.data, "portable-jobs.json");
const checkpointPath = () => join(paths.data, "assets", "episodes");
const requestsPath = () => join(paths.data, "assets", "portable-requests");

async function exists(path) {
  try { return (await lstat(path)).isFile(); }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

function backendEnv() {
  const env = {};
  for (const name of ["SystemRoot", "SystemDrive", "windir", "OS", "PATHEXT", "ComSpec", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "ProgramFiles", "ProgramData", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "USERNAME"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const optionalTools = {
    YS_MANIM: join(paths.root, "tools", "manim", "manim.exe"),
    YS_LATEX_BIN: join(paths.root, "tools", "latex", "bin"),
    YS_YTDLP: join(paths.root, "tools", "yt-dlp", "yt-dlp.exe"),
    YS_WHISPER: join(paths.root, "tools", "whisper", "whisper-cli.exe"),
    YS_WHISPER_MODEL: join(paths.root, "tools", "whisper", "model.bin"),
  };
  return {
    ...env, ...credentials,
    ...(settings.comfyUrl ? { COMFYUI_URL: settings.comfyUrl } : {}),
    PATH: [dirname(paths.node), dirname(paths.ffmpeg), join(env.SystemRoot, "System32"), env.SystemRoot].join(delimiter),
    NODE_ENV: "production", NODE_OPTIONS: "--max-old-space-size=" + limits.heapMb,
    NEXT_TELEMETRY_DISABLED: "1", TEMP: paths.temp, TMP: paths.temp, STORE: "fs", LEDGER: "file",
    YS_PORTABLE: "1", YS_ROOT: paths.root, YS_APP_ROOT: paths.code, YS_UPDATE_CHECK: "0",
    YS_PORTABLE_SESSION: token, YS_WORKERS: String(limits.workers),
    YS_BROWSER_EXECUTABLE: paths.browser, YS_RENDER_GL: limits.gl,
    YS_RENDER_LOCK: join(paths.temp, "render.lock"), YS_RENDER_CONCURRENCY: String(limits.concurrency),
    YS_ENCODER_THREADS: String(limits.encoderThreads), YS_VIDEO_CACHE_BYTES: String(limits.videoCache),
    YS_GENERATION_PARALLELISM: String(limits.workers),
    ...Object.fromEntries(Object.entries(optionalTools).filter(([name]) => settings.detectedTools?.includes(name))),
  };
}

async function control(name, method = "GET") {
  const response = await fetch(studioUrl() + "/__portable/" + name, {
    method, headers: { "x-ys-portable": token, "x-ys-control": "desktop" }, signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Studio " + name + " failed (" + response.status + ").");
  return response.json();
}

async function startBackend() {
  token = randomBytes(32).toString("hex");
  secrets.add(token);
  expectedStop = false;
  const worker = spawn(paths.host, [], { cwd: paths.root, env: backendEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  host = worker;
  worker.stdin.on("error", () => {});
  const output = createInterface({ input: worker.stdout });
  const errors = createInterface({ input: worker.stderr });
  errors.on("line", (line) => log("backend", line));
  worker.once("exit", (code, signal) => {
    log("backend-exit", String(code ?? signal));
    if (host !== worker) return;
    host = undefined;
    if (!expectedStop && !startup && !exiting) {
      void splash("O Studio foi interrompido. Abra o aplicativo novamente para recuperar a sessão.");
      void ask({
        type: "error", message: "O servidor local encerrou inesperadamente.",
        title: "Studio interrompido", buttons: ["Fechar"],
        detail: "Os resultados gravados permanecem no armazenamento portátil. Feche e abra o aplicativo para verificar a recuperação.",
      });
    }
  });
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("O servidor local excedeu o prazo de inicialização.")), 90000);
    const failed = (error) => { clearTimeout(timer); reject(error); };
    worker.once("error", failed);
    worker.once("exit", (code) => failed(new Error("O servidor local encerrou durante a inicialização (" + code + ").")));
    output.on("line", (line) => {
      if (!line.startsWith("PORTABLE_READY ")) return log("backend", line);
      clearTimeout(timer);
      try { resolve(JSON.parse(line.slice("PORTABLE_READY ".length))); }
      catch (error) { reject(error); }
    });
  });
  port = ready.port;
  await control("status");
  const page = await fetch(studioUrl() + "/", { headers: { "x-ys-portable": token }, signal: AbortSignal.timeout(20000) });
  if (!page.ok) throw new Error("A interface do Studio retornou HTTP " + page.status);
  await page.body.cancel();
  log("studio-ready", "port=" + port + " pid=" + ready.pid + " host=" + worker.pid);
}

function processExit(worker, timeout = 15000) {
  return once(worker, "exit", { signal: AbortSignal.timeout(timeout) }).catch((error) => {
    if (worker.exitCode === null && worker.signalCode === null) throw error;
  });
}

async function stopBackend(force = false) {
  const worker = host;
  if (!worker) return;
  expectedStop = true;
  const finished = processExit(worker);
  if (force) worker.stdin.end();
  else {
    try { await control("stop", "POST"); }
    catch (error) {
      // The server can close its connection immediately after flushing the last response.
      if (host === worker) await Promise.race([finished, wait(1500)]);
      if (host === worker) { expectedStop = false; void finished.catch(() => {}); throw error; }
    }
  }
  await finished;
}

async function idle(drain, timeout = 2000) {
  await control(drain ? "drain" : "pause", "POST");
  const end = Date.now() + timeout;
  for (;;) {
    const state = await control("status");
    const running = state.jobs.filter((job) => job.status === "running").length;
    if (!running && !state.mutations && !state.dispatching) return true;
    if (Date.now() >= end) return false;
    if (drain) notify("Aguardando " + running + " tarefas e " + state.mutations + " gravações em andamento…");
    await wait(500);
  }
}

async function configure(patch) {
  const updated = { ...settings, ...patch };
  await writeJson(settingsPath(), updated);
  settings = updated;
}

async function backup() {
  const target = settings.backupFolder ?? paths.backups;
  const path = await createBackup(paths, target, manifest.version);
  await configure({ lastBackup: new Date().toISOString(), lastBackupPath: path });
  log("backup-complete");
  return path;
}

async function runExclusive(task, { restart = false } = {}) {
  if (operation || exiting || confirming || startup || !host) throw new Error("O Studio está ocupado.");
  operation = true;
  try {
    if (!(await idle(false))) throw new Error("Aguarde a conclusão das tarefas em execução.");
    if (restart) await stopBackend();
    try { return await task(); }
    finally {
      if (restart) {
        await startBackend();
        await window.loadURL(studioUrl() + "/portable-system");
      }
    }
  } finally {
    if (!restart || host) await control("resume", "POST").catch(() => {});
    operation = false;
  }
}

async function recoveryInfo() {
  const previous = await readJson(sessionPath(), null);
  const tasks = await readJson(jobPath(), []);
  if ((!previous || previous.state === "clean") && !tasks.some((task) => task.status === "running" || task.status === "interrupted")) return;
  const inconsistent = [];
  try {
    for await (const [key, path] of filesUnder(paths.data)) {
      if (/(?:\.part(?:\.|$)|\.tmp$)/.test(key)) inconsistent.push(key);
      if (key.endsWith("/state.json")) {
        try { await readJson(path); }
        catch { inconsistent.push(key + " (JSON inválido)"); }
      }
      if (inconsistent.length >= 40) break;
    }
  } catch (error) { inconsistent.push(clean(error.message)); }
  return { previous: previous?.started ?? "Desconhecida", inconsistent };
}

async function checkpoint() {
  let latest;
  try {
    const entries = await readdir(checkpointPath(), { withFileTypes: true });
    for (const entry of entries.filter((entry) => entry.isDirectory())) {
      const state = await readJson(join(checkpointPath(), entry.name, "state.json"), null).catch(() => null);
      for (const [stage, time] of Object.entries(state?.done ?? {})) {
        if (typeof time === "string" && Number.isFinite(Date.parse(time)) && (!latest || time > latest.time)) {
          latest = { time, label: state.id + " · " + stage + " · " + time };
        }
      }
    }
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  return latest?.label;
}

async function externalRequests() {
  let files;
  try { files = await readdir(requestsPath(), { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const requests = [];
  for (const file of files) {
    if (!file.isFile() || !/^[a-f0-9]{64}\.json$/.test(file.name)) continue;
    const request = await readJson(join(requestsPath(), file.name), null);
    if (request?.status === "uncertain") requests.push({ ...request, key: file.name });
  }
  return requests;
}

async function currentStatus() {
  const state = await control("status");
  const detected = settings.detectedTools ?? [];
  return {
    version: manifest.version, distribution: manifest.distribution, root: paths.root, port, verified, settings,
    hardware, optimizer: limits, checkpoint: await checkpoint(), jobs: state.jobs.map(({ args, ...job }) => job), recovery: previousRecovery,
    requests: await externalRequests(),
    lastBackup: settings.lastBackup,
    optional: { Manim: detected.includes("YS_MANIM"), LaTeX: detected.includes("YS_LATEX_BIN"), ComfyUI: Boolean(settings.comfyUrl),
      Whisper: detected.includes("YS_WHISPER") && detected.includes("YS_WHISPER_MODEL"), "yt-dlp": detected.includes("YS_YTDLP") },
    vault: { exists: await exists(join(paths.config, "vault.json")), unlocked: Boolean(credentials), configured: Object.keys(credentials ?? {}) },
  };
}

async function saveAndExit() {
  if (confirming || exiting || operation || startup) return;
  confirming = true;
  try {
    const state = host ? await control("status").catch(() => null) : null;
    const jobs = state?.jobs ?? await readJson(jobPath(), []);
    const count = (status) => jobs.filter((job) => job.status === status).length;
    const result = await ask({
      type: "question", title: "Salvar e sair", message: "Deseja salvar seu progresso e encerrar o AI Video Factory?",
      detail: [
        "Tarefas em execução: " + count("running"), "Tarefas pendentes: " + count("pending"),
        "Produções interrompidas disponíveis para revisão: " + count("interrupted"),
        "Salvamento: os checkpoints já gravados ficam no SSD.",
        "Solicitações externas em andamento ou para revisar: " + (await externalRequests()).length,
      ].join("\n"),
      buttons: ["Salvar e sair", "Cancelar"], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (result.response !== 0) return;
    exiting = true;
    await splash("Bloqueando novas tarefas e solicitando checkpoints aos workers…");
    let cleanExit = Boolean(host);
    if (host) {
      try {
        cleanExit = await idle(true, 45000);
        if (cleanExit) {
          notify("Consolidando a fila e encerrando o servidor local…");
          await stopBackend();
        }
      } catch (error) {
        log("shutdown-error", error.message);
        cleanExit = false;
      }
    }
    if (!cleanExit && host) {
      const force = await ask({
        type: "warning", title: "Encerramento pendente", message: "Ainda há processos ou gravações em andamento.",
        detail: "Forçar o encerramento pode interromper gravações e deixar solicitações externas sem resultado confirmado.",
        buttons: ["Continuar no Studio", "Forçar encerramento"], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (force.response === 0) {
        await control("resume", "POST").catch(() => {});
        await window.loadURL(studioUrl());
        return;
      }
      await stopBackend(true);
    }
    notify("Registrando a sessão e liberando os arquivos do Studio…");
    await writeJson(sessionPath(), { ...sessionState, state: cleanExit ? "clean" : "interrupted", ended: new Date().toISOString() });
    log(cleanExit ? "clean-exit" : "forced-exit");
    await ask({
      type: "info", title: "AI Video Factory", message: "O Studio foi encerrado.",
      detail: "Feche este aviso e use a remoção segura do Windows para ejetar o SSD.", buttons: ["Fechar"], noLink: true,
    });
    allowClose = true;
    app.quit();
  } catch (error) {
    log("shutdown-error", error.message);
    await ask({ type: "error", title: "Encerramento", message: "Não foi possível completar o encerramento.", detail: clean(error.message), buttons: ["Fechar"] });
  } finally {
    confirming = false;
    exiting = false;
  }
}

const actions = {
  status: currentStatus,
  exit: saveAndExit,
  "open-data": () => shell.openPath(paths.data),
  "open-logs": () => shell.openPath(paths.logs),
  verify: async () => {
    await verifyDistribution(paths, manifest);
    verified = new Date().toISOString();
    return "Componentes conferidos com o manifesto.";
  },
  diagnostic: async () => {
    hardware = await profiler.probeEncoding(paths, await profiler.scan(paths));
    return "Diagnóstico concluído.";
  },
  profile: (value) => {
    if (!profiles.includes(value)) throw new Error("Perfil inválido.");
    return runExclusive(async () => {
      await configure({ profile: value });
      limits = optimizer.select(hardware, value, glAvailable());
    }, { restart: true });
  },
  schedule: async (days) => {
    if (![0, 1, 7].includes(days)) throw new Error("Frequência inválida.");
    await configure({ backupDays: days });
  },
  "backup-folder": async () => {
    const choice = await dialog.showOpenDialog(window, { title: "Destino do backup", properties: ["openDirectory", "createDirectory"] });
    if (!choice.canceled) await configure({ backupFolder: choice.filePaths[0] });
  },
  "comfy-url": (value) => {
    if (typeof value !== "string" || value.length > 200) throw new Error("Endereço inválido.");
    if (value) {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
          url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("Use o endereço HTTP local do ComfyUI.");
      value = url.origin;
    }
    return runExclusive(() => configure({ comfyUrl: value }), { restart: true });
  },
  "review-request": async (key) => {
    if (typeof key !== "string" || !/^[a-f0-9]{64}\.json$/.test(key)) throw new Error("Solicitação inválida.");
    const path = join(requestsPath(), key);
    const request = await readJson(path);
    if (request.status !== "uncertain") return;
    const result = await ask({
      type: "warning", title: "Revisar solicitação externa",
      message: "Autorizar uma nova tentativa?",
      detail: "Verifique o resultado e a cobrança no provedor antes de liberar a tentativa. Uma nova geração pode ser cobrada.\n" +
        request.provider + " · " + (request.requestId ?? "identificador indisponível"),
      buttons: ["Manter bloqueada", "Autorizar tentativa"], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (result.response === 1) {
      return runExclusive(async () => {
        const latest = await readJson(path);
        if (latest.status === "uncertain") await writeJson(path, { ...latest, status: "resolved", reviewed: new Date().toISOString() });
        return "Nova tentativa liberada. Retome a produção pelo episódio.";
      });
    }
  },
  backup: () => runExclusive(backup),
  restore: async (scope) => {
    const choice = await dialog.showOpenDialog(window, { title: "Manifesto do backup", properties: ["openFile"], filters: [{ name: "Manifesto", extensions: ["json"] }] });
    if (choice.canceled) return;
    const confirm = await ask({
      type: "warning", title: "Restaurar backup", message: "Substituir os dados selecionados pelo conteúdo deste backup?",
      detail: "O estado atual será salvo antes da restauração.", buttons: ["Cancelar", "Restaurar"], defaultId: 0, cancelId: 0,
    });
    if (confirm.response !== 1) return;
    return runExclusive(async () => {
      const transaction = await stageRestore(paths, choice.filePaths[0], scope, manifest.version);
      await createBackup(paths, paths.backups, manifest.version);
      await restore(paths, transaction);
      if (transaction.folders.includes("config")) credentials = undefined;
      settings = { ...defaults, ...await readJson(settingsPath(), {}) };
      limits = optimizer.select(hardware, settings.profile, glAvailable());
      previousRecovery = undefined;
      await writeJson(sessionPath(), sessionState);
      log("restore-complete");
    }, { restart: true });
  },
  "vault-unlock": (input) => runExclusive(async () => {
    if (typeof input?.password !== "string" || input.password.length > 512) throw new Error("Senha inválida.");
    credentials = await readVault(paths, input.password);
    for (const value of Object.values(credentials ?? {})) secrets.add(value);
  }, { restart: true }),
  "vault-save": (input) => runExclusive(async () => {
    const previous = await readVault(paths, input.password);
    const updated = { ...previous };
    for (const name of secretNames) {
      if (input["remove-" + name]) delete updated[name];
      else if (input[name]) updated[name] = input[name];
    }
    credentials = await writeVault(paths, input.password, updated);
    for (const value of Object.values(credentials)) secrets.add(value);
  }, { restart: true }),
};

function glAvailable() {
  return app.getGPUFeatureStatus().webgl === "enabled";
}

async function settingsWithOptionalTools() {
  const checks = {
    YS_MANIM: ["manim", "manim.exe"], YS_LATEX_BIN: ["latex", "bin", "latex.exe"],
    YS_YTDLP: ["yt-dlp", "yt-dlp.exe"], YS_WHISPER: ["whisper", "whisper-cli.exe"],
    YS_WHISPER_MODEL: ["whisper", "model.bin"],
  };
  const detected = await Promise.all(Object.entries(checks).map(async ([key, segments]) =>
    await exists(join(paths.root, "tools", ...segments)) ? key : undefined));
  return { ...defaults, ...await readJson(settingsPath(), {}), detectedTools: detected.filter(Boolean) };
}

function trusted(event) {
  return event.sender === window?.webContents && event.senderFrame === window.webContents.mainFrame &&
    Boolean(event.senderFrame?.url.startsWith(studioUrl() + "/"));
}

async function boot() {
  paths = portablePaths(process.execPath);
  app.setPath("userData", paths.profile);
  app.setPath("sessionData", paths.profile);
  app.setPath("temp", paths.temp);
  app.setAppLogsPath(paths.logs);
  process.env.TEMP = paths.temp;
  process.env.TMP = paths.temp;
  if (!app.requestSingleInstanceLock()) { allowClose = true; app.quit(); return; }
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("before-quit", (event) => {
    if (allowClose) return;
    event.preventDefault();
    void saveAndExit();
  });
  await app.whenReady();
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    width: 1340, height: 900, minWidth: 720, minHeight: 540, backgroundColor: "#101114",
    title: "AI Video Factory", webPreferences: { preload: join(own, "preload.cjs"), sandbox: true, contextIsolation: true },
  });
  window.on("close", (event) => {
    if (allowClose) return;
    event.preventDefault();
    void saveAndExit();
  });
  window.webContents.on("before-input-event", (_event, input) => {
    if (input.type === "keyDown" && input.key === "F11") window.setFullScreen(!window.isFullScreen());
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url) && !url.startsWith(studioUrl() + "/")) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(studioUrl() + "/")) event.preventDefault();
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders;
    for (const key of Object.keys(headers)) {
      if (["x-ys-portable", "x-ys-control"].includes(key.toLowerCase())) delete headers[key];
    }
    if (port && details.webContentsId === window.webContents.id && details.url.startsWith(studioUrl() + "/")) headers["x-ys-portable"] = token;
    callback({ requestHeaders: headers });
  });
  ipcMain.on("avf:escape", (event) => { if (trusted(event)) void saveAndExit(); });
  ipcMain.handle("avf:portable", (event, action, input) => {
    if (!trusted(event) || !Object.hasOwn(actions, action)) throw new Error("Ação indisponível.");
    return actions[action](input);
  });
  await splash("Verificando permissões e integridade dos componentes…");
  await completeRestore(paths);
  for (const folder of [paths.data, paths.config]) {
    await mkdir(folder, { recursive: true });
    if ((await lstat(folder)).isSymbolicLink()) throw new Error("O armazenamento não pode ser um link: " + folder);
  }
  manifest = await readJson(join(paths.root, "manifest.json"));
  const checked = await verifyDistribution(paths, manifest, { startup: true });
  verified = new Date().toISOString();
  log("startup-components-verified", String(checked));
  notify("Detectando hardware e carregando as configurações…");
  hardware = await profiler.scan(paths);
  settings = await settingsWithOptionalTools();
  if (!profiles.includes(settings.profile)) settings.profile = "automatic";
  limits = optimizer.select(hardware, settings.profile, glAvailable());
  notify("Verificando a sessão e os checkpoints…");
  previousRecovery = await recoveryInfo();
  sessionState = { schema: 1, started: new Date().toISOString(), state: "running" };
  await writeJson(sessionPath(), sessionState);
  notify("Iniciando o Studio, a fila e o servidor local…");
  await startBackend();
  startup = false;
  await window.loadURL(studioUrl());
  if (previousRecovery) {
    const result = await ask({
      type: "info", title: "Recuperação de produção", message: "Há uma sessão anterior para revisar.",
      detail: "Sessão: " + previousRecovery.previous + "\nCheckpoint: " + (await checkpoint() ?? "nenhum concluído") +
        "\nArquivos para revisar: " + previousRecovery.inconsistent.length + "\nAbra Portable System para consultar as tarefas e os arquivos.",
      buttons: ["Abrir Portable System", "Continuar"], cancelId: 1, noLink: true,
    });
    if (result.response === 0) await window.loadURL(studioUrl() + "/portable-system");
  }
  log("startup-complete");
  expiryTimer = setInterval(() => {
    if (settings.backupDays && !operation && !exiting && !confirming &&
        (!settings.lastBackup || Date.now() - Date.parse(settings.lastBackup) >= settings.backupDays * 86400000)) {
      void runExclusive(backup).catch((error) => log("automatic-backup", error.message));
    }
  }, 60000);
  expiryTimer.unref();
}

boot().catch(async (error) => {
  log("startup-error", error.stack);
  if (host) await stopBackend(true).catch(() => {});
  await app.whenReady();
  dialog.showErrorBox("AI Video Factory", clean(error.message));
  allowClose = true;
  app.quit();
});
