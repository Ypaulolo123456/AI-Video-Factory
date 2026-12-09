import { join } from "node:path";
import { readJson, writeJson } from "./files.mjs";

export class WorkerQueue {
  constructor(root, limit) {
    this.path = join(root, ".data", "portable-jobs.json");
    this.limit = limit;
    this.jobs = new Map();
    this.waiting = new Map();
    this.stoppers = new Map();
    this.paused = false;
    this.tail = Promise.resolve();
  }

  async load() {
    const saved = await readJson(this.path, []);
    for (const record of saved) {
      if (record.status === "running") record.status = "interrupted";
      this.jobs.set(record.episodeId, record);
    }
    await this.save();
  }

  snapshot() {
    return [...this.jobs.values()];
  }

  save() {
    const snapshot = this.snapshot().map((record) => ({ ...record }));
    this.tail = this.tail.catch(() => {}).then(() => writeJson(this.path, snapshot));
    return this.tail;
  }

  submit(episodeId, label, args, launch, cancel, stop) {
    if (this.paused) throw new Error("Portable Studio is saving or backing up.");
    this.jobs.set(episodeId, { episodeId, label, args, status: "pending", at: new Date().toISOString() });
    this.waiting.set(episodeId, { launch, cancel, stop });
    this.dispatch();
  }

  parked(id) {
    const job = this.jobs.get(id);
    return job?.status === "pending" && !this.waiting.has(id) ? job : undefined;
  }

  async dispatch() {
    if (this.dispatching) return;
    this.dispatching = true;
    try {
      // A crash before this resolves cannot leave an unrecorded live process.
      await this.save();
      while (!this.paused && this.waiting.size &&
          this.snapshot().filter((record) => record.status === "running").length < this.limit) {
        const [id, callbacks] = this.waiting.entries().next().value;
        this.jobs.get(id).status = "running";
        await this.save();
        if (this.paused || !this.waiting.has(id)) {
          if (this.waiting.has(id)) this.jobs.get(id).status = "pending";
          await this.save();
          break;
        }
        this.waiting.delete(id);
        this.stoppers.set(id, callbacks.stop);
        callbacks.launch();
      }
    } catch {
      this.paused = true;
      this.failure = "Portable queue could not persist worker state.";
    } finally { this.dispatching = false; }
  }

  finish(id, status) {
    const record = this.jobs.get(id);
    if (!record) return;
    this.waiting.delete(id);
    this.stoppers.delete(id);
    this.jobs.set(id, { ...record, status: status === "error" && this.stopping ? "interrupted" : status, at: new Date().toISOString() });
    this.dispatch();
  }

  cancelPending(id) {
    const callbacks = this.waiting.get(id);
    if (!callbacks) return;
    this.waiting.delete(id);
    callbacks.cancel();
    this.finish(id, "interrupted");
  }

  requestStop() {
    this.paused = true;
    this.stopping = true;
    for (const stop of this.stoppers.values()) stop();
  }
}
