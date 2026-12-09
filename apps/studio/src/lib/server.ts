import "server-only";
import { createHash } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { LocalizedError, msg, type Msg } from "@ys/core/messages";
import { createDb, DbCostLedger } from "@ys/db";
import {
  createProvidersFromEnv,
  InMemoryLedger,
  JsonlLedger,
  MediaGateway,
  measuredLatency,
  type CostEntry,
  type CostLedger,
  type ProviderAdapter,
  type Quota,
} from "@ys/media-gateway";
import { deadLock, EpisodeRepo, liveLock, type EstimateContext } from "@ys/pipeline/light";
import { createStoreFromEnv, type AssetStore } from "@ys/storage";

/** Monorepo kökü: stüdyo apps/studio içinden çalışır, veriler kökteki .data altındadır. */
// Çalışma anında çözülen veri klasörü; derleyicinin tüm projeyi pakete izlemesini engeller.
export const ROOT = resolve(/*turbopackIgnore: true*/ process.env.YS_ROOT ?? join(process.cwd(), "..", ".."));
export const APP_ROOT = resolve(/*turbopackIgnore: true*/ process.env.YS_APP_ROOT ?? ROOT);

/** Bölümün render klasörü (CLI'nin çalışma klasörü `.data/episodes`): video, Short, kareler, render önbelleği. */
export const workDirOf = (episodeId: string) => join(ROOT, ".data", "episodes", episodeId);

interface Studio {
  store: AssetStore;
  repo: EpisodeRepo;
  ledger: CostLedger;
  providers: ProviderAdapter[];
  skipped: Msg[];
  gateway: MediaGateway;
  jobs: Map<string, Job>;
  quotas: Map<string, { at: number; quota: Quota | undefined }>;
}

const g = globalThis as unknown as { __ys?: Studio };

function init(): Studio {
  if (g.__ys) {
    // HMR eski repository örneğini tutabilir; işler ve diğer canlı kaynaklar korunur.
    if (typeof g.__ys.repo.summaries !== "function") g.__ys.repo = new EpisodeRepo(g.__ys.store);
    return g.__ys;
  }
  const envFile = join(ROOT, ".env");
  if (!process.env.YS_PORTABLE && existsSync(envFile)) process.loadEnvFile(envFile);
  const store = createStoreFromEnv(process.env, join(ROOT, ".data", "assets"));
  // CLI ile aynı defter: LEDGER=db ise Postgres, değilse JSONL dosyası.
  const ledger: CostLedger =
    process.env.LEDGER === "db" && process.env.DATABASE_URL
      ? new DbCostLedger(createDb(process.env.DATABASE_URL))
      : new JsonlLedger(join(ROOT, ".data", "ledger.jsonl"));
  const { providers, skipped } = createProvidersFromEnv(process.env);
  // Stüdyonun gateway'i sadece kota sorgusu için; üretim CLI sürecinde yapılır.
  const gateway = new MediaGateway({ providers, store, ledger: new InMemoryLedger() });
  g.__ys = { store, repo: new EpisodeRepo(store), ledger, providers, skipped, gateway, jobs: new Map(), quotas: new Map() };
  return g.__ys;
}

export const store = () => init().store;
export const ledger = () => init().ledger;
export const repo = () => init().repo;
export const catalog = () => ({ providers: init().providers, skipped: init().skipped });

export async function ledgerEntries(episodeId?: string): Promise<CostEntry[]> {
  return init().ledger.list(episodeId);
}

type SnapshotLedger = CostLedger & { snapshot(): Promise<{ entries: CostEntry[]; revision: string }>; revision(): Promise<string> };
function hasSnapshots(value: CostLedger): value is SnapshotLedger {
  const candidate = value as SnapshotLedger;
  // Next paket katmanları global örneği paylaşır; farklı kurucuların instanceof sonucu aynı değildir.
  return typeof candidate.snapshot === "function" && typeof candidate.revision === "function";
}

export async function ledgerSnapshot(): Promise<{ entries: CostEntry[]; revision: string }> {
  const value = init().ledger;
  if (hasSnapshots(value)) return value.snapshot();
  const entries = await value.list();
  return { entries, revision: createHash("sha256").update(JSON.stringify(entries)).digest("hex") };
}

export async function ledgerRevision(): Promise<string> {
  const value = init().ledger;
  return hasSnapshots(value) ? value.revision() : (await ledgerSnapshot()).revision;
}

export async function episodeSpentUsd(episodeId: string): Promise<number> {
  return (await init().ledger.spent(episodeId)) / 1_000_000;
}

/** Tahmin motorunun girdisi: etkin sağlayıcılar ve defterden ölçülen gecikmeler. */
export async function estimateContext(entries?: readonly CostEntry[]): Promise<EstimateContext> {
  return { providers: init().providers, latency: measuredLatency(entries ?? await ledgerEntries()) };
}

const QUOTA_TTL_MS = 60_000;

/** Sağlayıcı kotası; arayüz sık yenilendiği için 60 sn önbelleklenir. */
export async function quotaOf(providerId: string): Promise<Quota | undefined> {
  const { quotas, gateway } = init();
  const hit = quotas.get(providerId);
  if (hit && Date.now() - hit.at < QUOTA_TTL_MS) return hit.quota;
  const quota = await gateway.quota(providerId);
  quotas.set(providerId, { at: Date.now(), quota });
  return quota;
}

// ---------------- arka plan işleri ----------------

export interface Job {
  episodeId: string;
  label: string;
  status: "pending" | "running" | "done" | "error";
  startedAt: string;
  endedAt?: string;
  log: string[];
  child?: ChildProcess;
}

export type JobView = Omit<Job, "child">;

const MAX_LOG = 400;

interface PortableQueue {
  submit(id: string, label: string, args: string[], launch: () => void, cancel: () => void, stop: () => void): void;
  parked(id: string): { label: string; args?: string[] } | undefined;
  finish(id: string, status: "done" | "error" | "interrupted"): void;
  cancelPending(id: string): void;
}

const portableQueue = () => (globalThis as { __ysPortableQueue?: PortableQueue }).__ysPortableQueue;

/**
 * Ağır işi (ajanlar, görsel/video üretimi, render) ayrı bir CLI sürecinde çalıştırır.
 * Stüdyo sunucusu hafif kalır; aynı komut ileride Trigger.dev task'ına taşınabilir.
 */
export function startJob(episodeId: string, label: string, args: string[]): JobView {
  const { jobs } = init();
  const current = jobs.get(episodeId);
  if (current?.status === "running" || current?.status === "pending") throw new LocalizedError(msg("api.jobRunning", { label: current.label }));
  const queue = portableQueue();
  const job: Job = { episodeId, label, status: queue ? "pending" : "running", startedAt: new Date().toISOString(), log: [] };
  const launch = () => launchJob(job, args, queue);
  if (queue) {
    if (args[0] === "skills") throw new Error("Developer tools are installed separately from Portable Studio.");
    queue.submit(episodeId, label, args, launch, () => {
      job.status = "error";
      job.endedAt = new Date().toISOString();
    }, () => {
      if (job.child?.connected) job.child.send({ type: "portable-stop" }, () => {});
    });
  } else {
    launch();
  }
  jobs.set(episodeId, job);
  return view(job);
}

export function resumePending(episodeId: string): JobView | undefined {
  const pending = portableQueue()?.parked(episodeId);
  if (!pending?.args?.length || !["episode", "bank", "render-demo"].includes(pending.args[0] ?? "")) return;
  return startJob(episodeId, pending.label, pending.args);
}

function launchJob(job: Job, args: string[], queue?: PortableQueue) {
  const tsx = join(APP_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const cli = join(APP_ROOT, "apps", "cli", "src", "index.ts");
  const child = spawn(process.execPath, queue ? ["--import", pathToFileURL(join(APP_ROOT, "node_modules", "tsx", "dist", "loader.mjs")).href, cli, ...args] : [tsx, cli, ...args], {
    cwd: ROOT,
    env: process.env,
    windowsHide: true,
    // Kendi süreç grubunda (Windows: kendi gizli konsolu): Stüdyo'yu durduran Ctrl+C işe ulaşmasın. 5 Kas: Stüdyo yeniden
    // derlenmek için iki kez durduruldu, ikisinde de render %10'da sessizce öldü; kilitler bırakılmadı, günlüğe satır düşmedi.
    detached: !queue,
    ...(queue ? { stdio: ["ignore", "pipe", "pipe", "ipc"] } as const : {}),
  });
  job.status = "running";
  job.child = child;
  const secrets = queue ? ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "ELEVENLABS_API_KEY", "FAL_KEY"].map((key) => process.env[key]).filter(Boolean) as string[] : [];
  let buffered = "";
  const record = (line: string) => {
    if (!line.trim()) return;
    for (const secret of secrets) line = line.replaceAll(secret, "[REDACTED]");
    if (queue) line = line.replace(/([?&](?:key|token|api_key|access_token)=)[^&\s]+/gi, "$1[REDACTED]");
    job.log.push(line);
    if (job.log.length > MAX_LOG) job.log.splice(0, job.log.length - MAX_LOG);
    if (queue) {
      const key = job.episodeId.replace(/[^a-z0-9_-]/gi, "_");
      try { appendFileSync(join(ROOT, "logs", "worker-" + key + ".log"), line + "\n"); }
      catch { /* O progresso permanece disponível na interface. */ }
    }
  };
  const push = (chunk: Buffer) => {
    if (!queue) return chunk.toString("utf8").split(/\r?\n/).forEach(record);
    const lines = (buffered + chunk.toString("utf8")).split(/\r?\n/);
    buffered = lines.pop() ?? "";
    lines.forEach(record);
  };
  child.stdout?.on("data", push);
  child.stderr?.on("data", push);
  // "exit": süreç bitince. "close" ise stdout'u devralan torun süreçler (Chrome) kapanana kadar gecikebiliyor ve iş
  // sonsuza dek "çalışıyor" görünüyordu (30 Eki).
  const finish = (code: number | null, signal?: NodeJS.Signals | null, failure?: string) => {
    if (job.status !== "running") return;
    if (buffered) record(buffered);
    job.status = code === 0 ? "done" : "error";
    // Sessiz çöküşler (yerel modül, bellek) kayıtta hiçbir satır bırakmıyordu; çıkış kodu Windows'ta onaltılık okunur.
    if (code !== 0) job.log.push(failure ?? `Süreç çıkış kodu: ${code === null ? signal : `${code} (0x${(code >>> 0).toString(16).toUpperCase()})`}`);
    job.endedAt = new Date().toISOString();
    delete job.child;
    queue?.finish(job.episodeId, job.status);
  };
  child.on("exit", finish);
  child.on("close", finish);
  // Süreç hiç başlatılamazsa (node ya da tsx yolu yok, izin, bellek) "exit" gelmez, "error" gelir. Dinleyicisi olmayan
  // "error" olayı yakalanmamış istisnadır: tek bir işin başlayamaması Stüdyo sunucusunu kapatırdı.
  child.on("error", (e: Error) => finish(null, null, `Süreç başlatılamadı: ${e.message}`));
}

export function cancelJob(episodeId: string): void {
  const job = init().jobs.get(episodeId);
  if (job?.status === "pending") portableQueue()?.cancelPending(episodeId);
  if (job?.status === "running") {
    if (job.child?.connected && portableQueue()) {
      job.child.send({ type: "portable-stop" }, () => {});
    } else job.child?.kill();
    job.log.push("İptal edildi.");
  }
}

const ZOMBIE_GRACE_MS = 60_000;

/**
 * Bölümde iş sürüyor mu: Stüdyo'nun işi ya da durum dosyasına göre (CLI'dan başlayanlar). Stüdyo'nun işi durum dosyasının
 * son kaydından sonra bittiyse (iptal, çökme) dosyadaki "sürüyor" bayattır: süreç aşamayı kapatamadan öldü.
 */
export async function episodeBusy(episodeId: string, state: { heartbeatAt?: string }, fileStatus: string): Promise<boolean> {
  const job = init().jobs.get(episodeId);
  if (job?.status === "pending") return true;
  // Kesin bilgi: çalışma kilidi (CLI süreçleri dahil). Sahibi canlıysa "takıldı" görünse de iş sürüyor; ölmüşse
  // dosyadaki "sürüyor" bayattır (iptal, çökme).
  const locked = Boolean(await liveLock(init().store, episodeId));
  if (job?.status === "running") {
    if (locked || fileStatus === "running") return true;
    // Pipeline bitti (kilit bırakıldı, aşama kapandı) ama süreç kapanmadı (açık kalan tarayıcı vb.): ölü iş. Kapatılır ki
    // kullanıcı devam ettirebilsin. Yalnız bu iş başladıktan sonra pipeline gerçekten çalışıp en az ZOMBIE_GRACE_MS önce
    // durduysa: yeni başlayan süreç ilk saniyelerde kilidi henüz almamıştır, onu öldürmek "devam"ı bozuyordu (30 Eki).
    const heartbeat = state.heartbeatAt ? Date.parse(state.heartbeatAt) : NaN;
    const ranAfterStart = heartbeat > Date.parse(job.startedAt);
    if (!ranAfterStart || Date.now() - heartbeat < ZOMBIE_GRACE_MS) return true;
    job.child?.kill();
    job.status = "error";
    job.endedAt = new Date().toISOString();
    job.log.push("Süreç pipeline bittikten sonra kapanmadı; sonlandırıldı.");
    delete job.child;
    portableQueue()?.finish(episodeId, "error");
    return false;
  }
  if (locked) return true;
  if (fileStatus !== "running") return false;
  // Kilidin sahibi öldüyse (çökme, öldürülme) dosyadaki "sürüyor" kesin bayattır.
  if (await deadLock(init().store, episodeId)) return false;
  return !(job?.endedAt && job.endedAt >= (state.heartbeatAt ?? ""));
}

/** Silinen bölümün (bitmiş) işi listeden düşer. */
export function forgetJob(episodeId: string): void {
  init().jobs.delete(episodeId);
}

export function getJob(episodeId: string): JobView | undefined {
  const job = init().jobs.get(episodeId);
  return job && view(job);
}

const view = ({ child: _child, ...rest }: Job): JobView => ({ ...rest, log: [...rest.log] });
