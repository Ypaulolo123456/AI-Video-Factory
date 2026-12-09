import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { before, test } from "node:test";
import { createBackup, restore, stageRestore } from "./backups.mjs";
import { readJson, safeRelative } from "./files.mjs";
import { readVault, writeVault } from "./vault.mjs";
import { WorkerQueue } from "./worker-queue.mjs";

const sandbox = resolve("dist", "portable-unit-validation");
before(() => mkdir(sandbox, { recursive: true }));

async function fixture() {
  const root = await mkdtemp(join(sandbox, "teste-"));
  const paths = { root, data: join(root, ".data"), config: join(root, "config"), backups: join(root, "backups"), temp: join(root, "temp") };
  for (const directory of Object.values(paths).slice(1)) await mkdir(directory);
  return paths;
}

test("a portable vault survives a different root and authenticates its ciphertext", async () => {
  const first = await fixture();
  const second = await fixture();
  const secrets = { GEMINI_API_KEY: "local-fixture-value" };
  const password = "senha-de-teste";
  await writeVault(first, password, secrets);
  const box = await readFile(join(first.config, "vault.json"), "utf8");
  assert(!box.includes(secrets.GEMINI_API_KEY));
  await writeFile(join(second.config, "vault.json"), box);
  assert.deepEqual(await readVault(second, password), secrets);
  await assert.rejects(readVault(second, "wrong-password"));
});

test("backup verifies files, deduplicates copies and restores the selected data", async () => {
  const paths = await fixture();
  const file = join(paths.data, "episódio.bin");
  await writeFile(file, "finished video fixture");
  const first = await createBackup(paths, paths.backups, "0.7.8");
  await createBackup(paths, paths.backups, "0.7.8");
  assert.equal((await readdir(join(paths.backups, "avf-blobs"))).length, 1);
  await writeFile(file, "new project state");
  await writeFile(join(paths.config, "other.json"), "{}");
  const transaction = await stageRestore(paths, first, "projects", "0.7.8");
  await restore(paths, transaction);
  assert.equal(await readFile(file, "utf8"), "finished video fixture");
  assert.equal(await readFile(join(paths.config, "other.json"), "utf8"), "{}");
  assert.equal(await readFile(join(paths.backups, transaction.id + "-previous", ".data", "episódio.bin"), "utf8"), "new project state");
  const manifest = await readJson(first);
  await writeFile(join(paths.backups, "avf-blobs", manifest.files[0].sha256), "altered");
  await assert.rejects(stageRestore(paths, first, "all", "0.7.8"), /Wrong backup size/);
  assert.throws(() => safeRelative(paths.root, ".data/../outside"));
  assert.throws(() => safeRelative(paths.root, ".data/CON.txt"));
});

test("a pending worker is preserved and a live worker becomes interrupted on restart", async () => {
  const paths = await fixture();
  const queue = new WorkerQueue(paths.root, 1);
  await queue.load();
  let started;
  const launch = new Promise((resolve) => { started = resolve; });
  queue.submit("first", "render", ["episode", "run", "first"], started, () => {}, () => {});
  await launch;
  queue.submit("second", "render", ["episode", "run", "second"], () => assert.fail("Exceeded worker limit"), () => {}, () => {});
  await queue.save();
  const reopened = new WorkerQueue(paths.root, 1);
  await reopened.load();
  assert.equal(reopened.snapshot().find((job) => job.episodeId === "first").status, "interrupted");
  assert.deepEqual(reopened.parked("second").args, ["episode", "run", "second"]);
});
