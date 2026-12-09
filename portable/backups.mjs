import { randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, realpath, rename, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { filesUnder, inside, readJson, safeRelative, sha256, writeJson } from "./files.mjs";

const storage = [".data", "config"];
const scopes = { all: storage, projects: [".data"], settings: ["config"] };
const skip = (key) => /(?:^|\/)(?:\.store-cas\.sqlite(?:-.*)?|Singleton[^/]*|lockfile|Crashpad|\.render-tmp|Cache|Code Cache|GPUCache|DevToolsActivePort|\.env(?:\..*)?)$/i.test(key) || /\.(?:tmp|part)$/i.test(key);
const journalPath = (paths) => join(paths.temp, "restore.json");

async function exists(path) {
  try { await lstat(path); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

async function verifiedFile(path) {
  const info = await lstat(path);
  if (!info.isFile()) throw new Error("Invalid backup file: " + path);
  return info;
}

export async function createBackup(paths, folder, version) {
  const destination = await realpath(folder);
  if (inside(paths.root, destination) && destination.toLowerCase() !== paths.backups.toLowerCase()) {
    throw new Error("Escolha backups/ ou uma pasta fora da distribuição.");
  }
  const id = "avf-" + new Date().toISOString().replaceAll(":", "-") + "-" + randomUUID().slice(0, 8);
  const blobs = join(destination, "avf-blobs");
  await mkdir(blobs, { recursive: true });
  if (await realpath(blobs) !== blobs) throw new Error("Invalid backup storage link.");
  const files = [];
  for (const root of storage) {
    for await (const [key, path] of filesUnder(join(paths.root, root), "", skip)) {
      const digest = await sha256(path);
      const blob = join(blobs, digest);
      if (!(await exists(blob))) {
        const incomplete = blob + "." + id + ".tmp";
        try {
          await copyFile(path, incomplete);
          if (await sha256(incomplete) !== digest) throw new Error("File changed while backing up: " + key);
          await rename(incomplete, blob);
        } finally { await unlink(incomplete).catch(() => {}); }
      } else if (!(await verifiedFile(blob)) || await sha256(blob) !== digest) {
        throw new Error("Existing backup object failed checksum: " + digest);
      }
      files.push({ key: root + "/" + key, size: (await stat(path)).size, sha256: digest });
    }
  }
  const path = join(destination, id + ".json");
  await writeJson(path, { schema: 1, version, created: new Date().toISOString(), files });
  return path;
}

export async function stageRestore(paths, manifestPath, scope, version) {
  const folders = scopes[scope];
  if (!folders) throw new Error("Invalid restore scope.");
  const source = await realpath(manifestPath);
  const manifest = await readJson(source);
  if (manifest.schema !== 1 || typeof manifest.version !== "string" || !Array.isArray(manifest.files) ||
      manifest.version.split(".")[0] !== version.split(".")[0]) throw new Error("Unsupported backup format or version.");
  const id = "restore-" + randomUUID();
  const stage = join(paths.temp, id);
  const blobDirectory = join(dirname(source), "avf-blobs");
  if (await realpath(blobDirectory) !== blobDirectory) throw new Error("Invalid backup storage link.");
  const seen = new Set();
  for (const directory of folders) await mkdir(join(stage, directory), { recursive: true });
  for (const record of manifest.files) {
    const path = safeRelative(stage, record.key);
    const directory = record.key.split("/")[0];
    if (!storage.includes(directory) || skip(record.key) || seen.has(path.toLowerCase()) ||
        !/^[a-f0-9]{64}$/.test(record.sha256) || !Number.isSafeInteger(record.size) || record.size < 0) {
      throw new Error("Invalid backup file entry.");
    }
    seen.add(path.toLowerCase());
    if (!folders.includes(directory)) continue;
    const blob = join(blobDirectory, record.sha256);
    if ((await verifiedFile(blob)).size !== record.size) throw new Error("Wrong backup size: " + record.key);
    await mkdir(dirname(path), { recursive: true });
    await copyFile(blob, path);
    if (await sha256(path) !== record.sha256) throw new Error("Invalid backup checksum: " + record.key);
  }
  return { id, folders };
}

export async function restore(paths, transaction) {
  await writeJson(journalPath(paths), transaction);
  await completeRestore(paths);
}

export async function completeRestore(paths) {
  const journal = await readJson(journalPath(paths), null);
  if (!journal) return;
  if (!/^restore-[0-9a-f-]{36}$/.test(journal.id) || !Array.isArray(journal.folders) ||
      journal.folders.some((folder) => !storage.includes(folder))) throw new Error("Invalid restore journal.");
  const previous = join(paths.backups, journal.id + "-previous");
  await mkdir(previous, { recursive: true });
  for (const folder of journal.folders) {
    const staged = join(paths.temp, journal.id, folder);
    const live = join(paths.root, folder);
    const original = join(previous, folder);
    if (!(await exists(original))) await rename(live, original);
    if (await exists(staged)) {
      // Before a resumed restore, portablePaths may have recreated the empty base paths.
      if (await exists(live)) throw new Error("Live restore destination still exists: " + live);
      await rename(staged, live);
    }
    if (!(await exists(live))) throw new Error("Restore requires manual recovery from " + previous);
  }
  await unlink(journalPath(paths));
}
