import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { batch, sha256 as hash } from "../portable/files.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "dist", "portable");
const downloads = join(root, "dist", "portable-cache");
const stage = join(output, "build-" + randomUUID());
const code = join(stage, "app");
const desktop = join(root, "portable");
const shell = join(stage, "resources", "app");
const version = JSON.parse(await readFile(join(root, "package.json"), "utf8")).version;
const components = {
  electron: ["45.6.2", "https://github.com/electron/electron/releases/download/v45.6.2/electron-v45.6.2-win32-x64.zip", "0aa6bf239dec143cff672ff7e86ff8c1d4ff27b6539f604758d0607403905290"],
  node: ["26.14.0", "https://nodejs.org/dist/v26.14.0/node-v26.14.0-win-x64.zip", "3a86e25cddbf8d669289f91130c59ba6b0d4a0f4726a5a1d85f26ea50806920c"],
  ffmpeg: ["9.1", "https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip", "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd"],
  browser: ["157.0.8080.0", "https://storage.googleapis.com/chrome-for-testing-public/157.0.8080.0/win64/chrome-headless-shell-win64.zip", "ad0fe78fbe0783035fd71f81cd876a2e81962a40ac7de6b4f7afcbeb00901c11"],
};

function run(program, args, options = {}) {
  return new Promise((yes, no) => {
    const child = spawn(program, args, { cwd: root, stdio: "inherit", ...options });
    child.once("error", no);
    child.once("exit", (code) => code === 0 ? yes() : no(new Error(program + " exited with " + code)));
  });
}

async function unpack(name, target) {
  const [, url, digest] = components[name];
  const zip = join(downloads, name + ".zip");
  if (!(await stat(zip).catch(() => null))) {
    const partial = zip + "." + randomUUID() + ".part";
    await run("curl.exe", ["-fLsS", "--retry", "2", "-o", partial, url]);
    if (await hash(partial) !== digest) throw new Error("Invalid downloaded checksum for " + name);
    await rename(partial, zip);
  }
  if (await hash(zip) !== digest) throw new Error("Invalid cached checksum for " + name + " at " + zip);
  await mkdir(target, { recursive: true });
  await run(join(process.env.SystemRoot, "System32", "tar.exe"), ["-xf", zip, "-C", target]);
}

async function copy(source, destination, filter) {
  await mkdir(resolve(destination, ".."), { recursive: true });
  await cp(source, destination, { recursive: true, filter });
}

function sourceOnly(path) {
  return !["node_modules", "test", ".next", ".turbo", ".env", ".env.local"].includes(win32.basename(path)) &&
    !/\.test\.|\.tsbuildinfo$|^\.env\./.test(win32.basename(path));
}

async function stageCode() {
  for (const path of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "patches", "tsconfig.json", "packages", "apps"]) {
    await copy(join(root, path), join(code, path), sourceOnly);
  }
  // Studio uses the build produced from the current branch. Its production cache
  // is disposable and is intentionally excluded from the copied output.
  await run("cmd.exe", ["/d", "/s", "/c", "pnpm studio:build"], {
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", YS_UPDATE_CHECK: "0", YS_ROOT: stage },
  });
  await copy(join(root, "apps", "studio", ".next"), join(code, "apps", "studio", ".next"),
    (path) => !["cache", "diagnostics", "trace", "trace-build", "dev"].includes(win32.basename(path)));
}

async function materializeLinks(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.name === ".bin") continue;
    if (entry.isSymbolicLink()) {
      const target = await realpath(path);
      const rel = relative(code, target);
      if (!rel.startsWith("..") && !win32.isAbsolute(rel) && rel.startsWith("packages\\")) {
        // Workspace packages are installed as junctions. A common physical
        // scope lets their own imports resolve through standard Node lookup.
        await rm(path);
        continue;
      }
      let source = target;
      if (rel.startsWith("..") || win32.isAbsolute(rel)) {
        const linked = relative(join(root, "node_modules"), target);
        if (linked.startsWith("..") || win32.isAbsolute(linked) || !path.includes(join(".next", "node_modules"))) {
          throw new Error("Dependency escapes build: " + path);
        }
        const buildPackage = JSON.parse(await readFile(join(target, "package.json"), "utf8"));
        source = join(code, "node_modules", buildPackage.name);
        const runtimePackage = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
        if (runtimePackage.version !== buildPackage.version) throw new Error("Conflicting Next dependency: " + buildPackage.name);
      }
      const temp = path + ".portable-copy";
      await copy(source, temp, sourceOnly);
      // Remove only this verified link, using a non-recursive operation.
      if (!(await lstat(path)).isSymbolicLink()) throw new Error("Expected dependency link: " + path);
      await rm(path);
      await rename(temp, path);
    } else if (entry.isDirectory()) {
      await materializeLinks(path);
    }
  }
}

async function manifestFiles(directory) {
  const result = {};
  const entries = (await readdir(directory, { recursive: true, withFileTypes: true })).filter((entry) => !entry.isDirectory());
  await batch(entries, async (entry) => {
    const path = join(entry.parentPath, entry.name);
    if (!entry.isFile()) throw new Error("Distribution contains a filesystem link: " + path);
    result[relative(directory, path).replaceAll("\\", "/")] = await hash(path, (await stat(path)).size);
  });
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Portable build requires Windows x64.");
await mkdir(downloads, { recursive: true });
await mkdir(stage, { recursive: true });
console.log("Staging portable build in " + stage);
await Promise.all([
  unpack("electron", stage),
  unpack("node", join(stage, "runtime")),
  unpack("ffmpeg", join(stage, "tools")),
  unpack("browser", join(stage, "tools", "browser")),
  stageCode(),
]);

await run("cmd.exe", ["/d", "/s", "/c", "pnpm install --prod --frozen-lockfile --ignore-scripts --config.node-linker=hoisted --filter @ys/studio... --filter @ys/cli... --filter ai-video-factory"], { cwd: code });
await materializeLinks(code);
for (const entry of await readdir(join(code, "packages"), { withFileTypes: true })) {
  if (entry.isDirectory()) await copy(join(code, "packages", entry.name), join(code, "node_modules", "@ys", entry.name), sourceOnly);
}
await rename(join(stage, "electron.exe"), join(stage, "AI Video Factory.exe"));
await rename(join(stage, "runtime", "node-v26.14.0-win-x64"), join(stage, "runtime", "node-distribution"));
await mkdir(join(stage, "runtime", "node"), { recursive: true });
for (const file of ["node.exe", "LICENSE"]) {
  await rename(join(stage, "runtime", "node-distribution", file), join(stage, "runtime", "node", file));
}
const obsoleteRuntime = resolve(stage, "runtime", "node-distribution");
if (relative(stage, obsoleteRuntime) !== join("runtime", "node-distribution")) throw new Error("Invalid runtime staging path");
await rm(obsoleteRuntime, { recursive: true });
await rename(join(stage, "tools", "ffmpeg-9.1-essentials_build"), join(stage, "tools", "ffmpeg"));
await rm(join(stage, "tools", "ffmpeg", "bin", "ffplay.exe"), { force: true });
await copy(desktop, shell, (path) => !/\.test\.mjs$|Host\.cs$/.test(path));
await writeFile(join(shell, "package.json"), JSON.stringify({ name: "ai-video-factory-portable", productName: "AI Video Factory", version, type: "module", main: "main.mjs" }));
await copy(join(desktop, "backend.mjs"), join(code, "apps", "studio", "portable-backend.mjs"));
for (const file of ["worker-queue.mjs", "files.mjs"]) {
  await copy(join(desktop, file), join(code, "apps", "studio", file));
}
await run(join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), [
  "/nologo", "/target:exe", "/platform:x64", "/out:" + join(stage, "runtime", "PortableHost.exe"), join(desktop, "PortableHost.cs"),
]);
await copy(join(root, "LICENSE"), join(stage, "licenses", "AI-Video-Factory.txt"));
await copy(join(desktop, "THIRD-PARTY.md"), join(stage, "licenses", "THIRD-PARTY.md"));
const files = await manifestFiles(stage);
await writeFile(join(stage, "manifest.json"), JSON.stringify({ schema: 1, version, distribution: "1.0.0", platform: "win32-x64", components, files }, null, 2));
for (const name of [".data", "config", "cache", "temp", "backups", "logs"]) await mkdir(join(stage, name));

const final = join(output, "AI Video Factory");
if (await stat(final).catch(() => null)) {
  const previous = join(output, "previous-" + randomUUID());
  await rename(final, previous);
  try { await rename(stage, final); }
  catch (error) { await rename(previous, final); throw error; }
  console.log("Previous distribution preserved at " + previous);
} else {
  await rename(stage, final);
}
console.log("Distribution ready: " + final);
