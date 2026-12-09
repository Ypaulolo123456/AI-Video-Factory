import { createHash, randomUUID } from "node:crypto";
import { createReadStream, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { lstat, open, readFile, readdir, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const inside = (root, path) => {
  const diff = relative(root, path);
  return diff === "" || (!isAbsolute(diff) && diff !== ".." && !diff.startsWith(".." + sep));
};

export function portablePaths(executable) {
  const root = realpathSync(dirname(executable));
  const folders = Object.fromEntries(Object.entries({
    root: ".", code: "app", data: ".data", config: "config", cache: "cache", temp: "temp",
    backups: "backups", logs: "logs", profile: "cache/studio", ffmpeg: "tools/ffmpeg/bin/ffmpeg.exe",
    ffprobe: "tools/ffmpeg/bin/ffprobe.exe", browser: "tools/browser/chrome-headless-shell-win64/chrome-headless-shell.exe",
    node: "runtime/node/node.exe", host: "runtime/PortableHost.exe",
  }).map(([key, path]) => [key, resolve(root, path)]));
  for (const key of ["cache", "temp", "backups", "logs", "profile"]) {
    const path = folders[key];
    mkdirSync(path, { recursive: true });
    if (lstatSync(path).isSymbolicLink() || !inside(root, realpathSync(path))) throw new Error("Invalid portable folder: " + path);
  }
  return folders;
}

export async function readJson(path, missing) {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT" && arguments.length > 1) return missing;
    throw error;
  }
}

export async function writeJson(path, value) {
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    const handle = await open(temporary, "wx");
    try {
      await handle.writeFile(JSON.stringify(value, null, 2));
      await handle.sync();
    } finally { await handle.close(); }
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

export async function sha256(path, size) {
  if (size !== undefined && size <= 4 * 1024 ** 2) {
    return createHash("sha256").update(await readFile(path)).digest("hex");
  }
  const hash = createHash("sha256");
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest("hex");
}

export function safeRelative(root, key) {
  if (typeof key !== "string" || key.split("/").some((part) =>
    !part || part === "." || part === ".." || /[\\:\x00-\x1f<>|"*?]|[. ]$/.test(part) ||
    /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
    throw new Error("Invalid relative path");
  }
  const path = resolve(root, ...key.split("/"));
  if (!inside(root, path)) throw new Error("Path outside storage");
  return path;
}

export async function* filesUnder(root, prefix = "", skip = () => false) {
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const key = prefix + entry.name;
    if (skip(key)) continue;
    const path = join(root, entry.name);
    if (entry.isDirectory()) yield* filesUnder(path, key + "/", skip);
    else if (entry.isFile()) yield [key, path];
    else throw new Error("Unsupported storage link or file: " + key);
  }
}

export async function verifyDistribution(paths, manifest, { startup = false } = {}) {
  if (manifest.schema !== 1 || manifest.platform !== "win32-x64" || !manifest.files) throw new Error("Invalid distribution manifest.");
  for (const path of ["AI Video Factory.exe", paths.node, paths.ffmpeg, paths.ffprobe, paths.browser, paths.host]) {
    const key = (isAbsolute(path) ? relative(paths.root, path) : path).replaceAll("\\", "/");
    if (!manifest.files[key]) throw new Error("Component absent from manifest: " + key);
  }
  const parents = new Set();
  const entries = Object.entries(manifest.files);
  const selected = startup ? entries.filter(([key]) => !key.includes("/") ||
    /^(?:tools|runtime|resources)\//.test(key) || /\.(?:node|dll|exe)$/i.test(key) ||
    /^(?:app\/package\.json|app\/apps\/studio\/(?:portable-backend\.mjs|\.next\/[^/]*manifest\.json|\.next\/BUILD_ID))$/.test(key)) : entries;
  await batch(selected, async ([key, expected]) => {
    const path = safeRelative(paths.root, key);
    const parent = dirname(path);
    if (!parents.has(parent)) {
      if (relative(parent, realpathSync(parent))) throw new Error("Unexpected component link: " + key);
      parents.add(parent);
    }
    const info = await lstat(path);
    if (!info.isFile() || await sha256(path, info.size) !== expected) throw new Error("Integrity check failed: " + key);
  });
  return selected.length;
}

export async function batch(items, action) {
  for (let i = 0; i < items.length; i += 32) await Promise.all(items.slice(i, i + 32).map(action));
}
