import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import next from "next";
import { WorkerQueue } from "./worker-queue.mjs";

const secret = Buffer.from(process.env.YS_PORTABLE_SESSION);
delete process.env.YS_PORTABLE_SESSION;
const queue = new WorkerQueue(process.env.YS_ROOT, Number(process.env.YS_WORKERS) || 1);
await queue.load();
globalThis.__ysPortableQueue = queue;

const application = next({ dev: false });
await application.prepare();
const handler = application.getRequestHandler();
let mutations = 0;
const status = () => ({ paused: queue.paused, jobs: queue.snapshot(), failure: queue.failure, dispatching: queue.dispatching, mutations });
const write = (res, statusCode, body) => {
  res.writeHead(statusCode, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

const server = createServer(async (req, res) => {
  const credential = Buffer.from(req.headers["x-ys-portable"] ?? "");
  if (req.headers.host !== "127.0.0.1:" + server.address().port ||
      credential.length !== secret.length || !timingSafeEqual(credential, secret)) {
    write(res, 403, { error: "Restricted to the local desktop session." });
    return;
  }
  delete req.headers["x-ys-portable"];
  if (req.url.startsWith("/__portable/")) {
    if (req.headers["x-ys-control"] !== "desktop") return write(res, 403, {});
    if (req.url === "/__portable/status") return write(res, 200, status());
    if (req.method !== "POST") return write(res, 405, {});
    switch (req.url) {
      case "/__portable/pause":
        queue.paused = true;
        return write(res, 200, status());
      case "/__portable/drain":
        queue.requestStop();
        return write(res, 200, status());
      case "/__portable/resume":
        if (queue.failure) return write(res, 503, status());
        queue.stopping = false;
        queue.paused = false;
        void queue.dispatch();
        return write(res, 200, status());
      case "/__portable/stop":
        if (!queue.paused || queue.dispatching || mutations || queue.snapshot().some((job) => job.status === "running")) {
          return write(res, 409, { error: "Writes or workers are still active." });
        }
        try { await queue.save(); }
        catch { return write(res, 500, { error: "Could not flush worker journal." }); }
        write(res, 200, status());
        server.close(() => process.exit(0));
        server.closeAllConnections();
        return;
      default:
        return write(res, 404, {});
    }
  }
  // Prevent a same-origin maintenance lock from racing a Studio mutation.
  const mutating = !["GET", "HEAD", "OPTIONS"].includes(req.method);
  if (mutating && queue.paused) return write(res, 503, { error: "Studio is saving or backing up." });
  if (mutating) mutations++;
  try { await handler(req, res); }
  catch { if (!res.headersSent) write(res, 500, { error: "Studio request failed." }); else res.destroy(); }
  finally { if (mutating) mutations--; }
});

server.listen(0, "127.0.0.1", () => {
  console.log("PORTABLE_READY " + JSON.stringify({ port: server.address().port, pid: process.pid }));
});
