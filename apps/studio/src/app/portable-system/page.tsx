"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";

interface Job {
  episodeId: string;
  label: string;
  status: string;
  at: string;
}

interface SystemStatus {
  version: string;
  distribution: string;
  root: string;
  port: number;
  verified: string;
  settings: { profile: string; backupDays: number; backupFolder?: string; comfyUrl?: string };
  optimizer: { profile: string; workers: number; concurrency: number; gl: string };
  hardware: {
    os: string; arch: string; processor: string; threads: number; cores: number | null;
    ram: number; freeRam: number; disk: number;
    gpu: { name: string; vram: number | null }[];
    encoders: string[]; decoders: string[]; accelerationMethods: string[];
    hardwareEncode: string | { name: string; usable: boolean }[];
  };
  optional: Record<string, boolean>;
  checkpoint?: string;
  jobs: Job[];
  recovery?: { previous: string; inconsistent: string[] };
  requests: { key: string; provider: string; episodeId: string; requestId?: string }[];
  lastBackup?: string;
  vault: { exists: boolean; unlocked: boolean; configured: string[] };
}

interface DesktopBridge {
  invoke(action: string, input?: unknown): Promise<unknown>;
}

const desktop = () => (window as Window & { avfDesktop?: DesktopBridge }).avfDesktop;
const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
const providers = [
  ["ANTHROPIC_API_KEY", "Anthropic"], ["FAL_KEY", "fal"], ["GEMINI_API_KEY", "Gemini"], ["ELEVENLABS_API_KEY", "ElevenLabs"],
] as const;
const statuses: Record<string, string> = { pending: "Pendente", running: "Em execução", interrupted: "Interrompida", done: "Concluída", error: "Falhou" };

export default function PortableSystem() {
  const [status, setStatus] = useState<SystemStatus>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState("all");
  const refresh = useCallback(async () => {
    const result = await desktop()?.invoke("status");
    if (result) setStatus(result as SystemStatus);
  }, []);

  useEffect(() => {
    void refresh().catch(() => {});
    const timer = window.setInterval(() => void refresh().catch(() => {}), 2500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function run(action: string, input?: unknown) {
    const bridge = desktop();
    if (!bridge) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await bridge.invoke(action, input);
      if (typeof result === "string") setMessage(result);
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, "") : String(error));
    } finally { setBusy(false); }
  }

  function vault(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    form.reset();
    void run(action, fields);
  }

  async function demo() {
    setBusy(true);
    try {
      const response = await fetch("/api/portable-demo", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      setMessage(response.ok ? "Demonstração local agendada. Acompanhe o resultado em Episódios." : "A demonstração já está em andamento ou o Studio está pausado.");
      await refresh();
    } catch {
      setMessage("O Studio não respondeu.");
    } finally { setBusy(false); }
  }

  async function resumePending(episodeId: string) {
    const response = await fetch("/api/portable-pending", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ episodeId }),
    });
    setMessage(response.ok ? "Tarefa agendada." : "A tarefa já foi agendada ou não pode ser retomada.");
    await refresh();
  }

  if (!status) return <h1 className="text-2xl font-semibold">Portable System</h1>;
  const { hardware, optimizer, settings } = status;
  const panel = "space-y-3 rounded-xl border border-line bg-panel p-4";
  const row = "flex flex-wrap gap-2";
  const button = "btn-secondary px-3 py-1.5";
  const facts = [
    ["Aplicação", status.version], ["Distribuição", status.distribution], ["Diretório raiz", status.root],
    ["Sistema", `${hardware.os} (${hardware.arch})`], ["Processador", hardware.processor],
    ["Núcleos e threads", `${hardware.cores ?? "Indisponível"} / ${hardware.threads}`],
    ["RAM livre e total", `${gib(hardware.freeRam)} / ${gib(hardware.ram)}`],
    ["GPU", hardware.gpu.map((gpu) => gpu.name + (gpu.vram ? " · " + gib(gpu.vram) : "")).join(", ") || "Não detectada"],
    ["Espaço disponível", gib(hardware.disk)], ["Studio local", `Pronto · 127.0.0.1:${status.port}`],
    ["Componentes", `Verificados em ${new Date(status.verified).toLocaleString()}`],
    ["Último checkpoint", status.checkpoint ?? "Sem checkpoint"], ["Último backup", status.lastBackup ?? "Sem backup"],
  ];

  return (
    <div lang="pt-BR" className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Portable System</h1>
        <button className="btn-primary" disabled={busy} onClick={() => void run("exit")}>Salvar e sair</button>
      </header>
      {message && <p role="status" className="rounded-lg border border-line bg-panel px-3 py-2">{message}</p>}
      <div className="grid gap-4 xl:grid-cols-2">
        <section className={panel}>
          <h2 className="font-semibold">Sistema e armazenamento</h2>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
            {facts.map(([label, value]) => <div key={label} className="contents"><dt className="text-muted">{label}</dt><dd className="break-all">{value}</dd></div>)}
          </dl>
          <div className={row}>
            <button className={button} disabled={busy} onClick={() => void run("verify")}>Verificar integridade</button>
            <button className={button} onClick={() => void run("open-data")}>Abrir dados</button>
            <button className={button} onClick={() => void run("open-logs")}>Abrir logs</button>
          </div>
        </section>
        <section className={panel}>
          <h2 className="font-semibold">Desempenho</h2>
          <label className={row}>Perfil de desempenho
            <select value={settings.profile} disabled={busy} onChange={(event) => void run("profile", event.target.value)}>
              <option value="automatic">Automático</option><option value="economy">Econômico</option>
              <option value="balanced">Equilibrado</option><option value="performance">Desempenho</option>
            </select>
          </label>
          <p className="text-muted text-sm">Perfil ativo: {optimizer.profile}. Até {optimizer.workers} workers e {optimizer.concurrency} páginas de renderização no navegador. WebGL: {optimizer.gl}.</p>
          <p className="text-muted text-sm">{hardware.encoders.length} codificadores e {hardware.decoders.length} decodificadores disponíveis no FFmpeg. Métodos compilados: {hardware.accelerationMethods.join(", ") || "nenhum"}.</p>
          {Array.isArray(hardware.hardwareEncode) && <p className="text-muted text-sm">Codificação de hardware testada: {hardware.hardwareEncode.map((entry) => `${entry.name} (${entry.usable ? "disponível" : "indisponível"})`).join(", ") || "nenhum codificador compatível"}.</p>}
          <p className="text-muted text-sm">Opcionais: {Object.entries(status.optional).map(([name, available]) => `${name} (${available ? "configurado" : "indisponível"})`).join(", ")}.</p>
          <div className={row}>
            <button className={button} disabled={busy} onClick={() => void run("diagnostic")}>Executar diagnóstico</button>
            <button className={button} disabled={busy} onClick={() => void demo()}>Renderizar demonstração local</button>
          </div>
          <form className={row} onSubmit={(event) => {
            event.preventDefault();
            void run("comfy-url", new FormData(event.currentTarget).get("comfy"));
          }}>
            <label>ComfyUI <input name="comfy" defaultValue={settings.comfyUrl} placeholder="http://127.0.0.1:8188" /></label>
            <button className={button} disabled={busy}>Salvar endereço</button>
          </form>
        </section>
        <section className={panel}>
          <h2 className="font-semibold">Backup e restauração</h2>
          <p className="text-muted text-sm">Use outro dispositivo para proteger os projetos contra falha ou perda deste SSD.</p>
          <label className={row}>Backup automático
            <select value={settings.backupDays} disabled={busy} onChange={(event) => void run("schedule", Number(event.target.value))}>
              <option value="0">Desativado</option><option value="1">Diário</option><option value="7">Semanal</option>
            </select>
          </label>
          <p className="break-all text-muted text-sm">{settings.backupFolder ?? "Pasta backups da distribuição"}</p>
          <div className={row}>
            <button className={button} disabled={busy} onClick={() => void run("backup-folder")}>Escolher destino</button>
            <button className={button} disabled={busy} onClick={() => void run("backup")}>Criar backup</button>
          </div>
          <label className={row}>Conteúdo da restauração
            <select value={scope} onChange={(event) => setScope(event.target.value)}>
              <option value="all">Integral</option><option value="projects">Projetos e histórico financeiro</option><option value="settings">Configurações</option>
            </select>
          </label>
          <button className={button} disabled={busy} onClick={() => void run("restore", scope)}>Restaurar backup</button>
        </section>
        <section className={panel}>
          <h2 className="font-semibold">Credenciais de provedores</h2>
          <p className="text-sm text-muted">{status.vault.unlocked ? "Cofre desbloqueado" : status.vault.exists ? "Cofre bloqueado" : "Cofre ainda não configurado"}. Sessões externas dependem da autenticação de cada ferramenta.</p>
          {status.vault.exists && !status.vault.unlocked ? (
            <form className="space-y-2" onSubmit={(event) => vault(event, "vault-unlock")}>
              <label className="block">Senha mestra <input name="password" type="password" required autoComplete="off" /></label>
              <button className={button} disabled={busy}>Desbloquear</button>
            </form>
          ) : (
            <form className="space-y-2" onSubmit={(event) => vault(event, "vault-save")}>
              {providers.map(([name, label]) => <label className="block text-sm" key={name}>{label}
                <input className="ml-2" name={name} type="password" autoComplete="off" placeholder={status.vault.configured.includes(name) ? "Configurada" : ""} />
                {status.vault.configured.includes(name) && <label className="ml-2"><input type="checkbox" name={"remove-" + name} /> Remover</label>}
              </label>)}
              <label className="block text-sm">Senha mestra <input name="password" type="password" required minLength={8} autoComplete="off" /></label>
              <button className={button} disabled={busy}>Salvar credenciais</button>
            </form>
          )}
        </section>
      </div>
      <section className={panel}>
        <h2 className="font-semibold">Tarefas e recuperação</h2>
        <p className="text-sm text-muted">{status.recovery ? `Sessão anterior: ${status.recovery.previous}.` : "Sessão normal."}</p>
        {!!status.recovery?.inconsistent.length && <ul className="list-disc pl-5 text-sm">{status.recovery.inconsistent.map((path) => <li key={path}>{path}</li>)}</ul>}
        {status.jobs.length === 0 ? <p className="text-sm text-muted">Sem tarefas registradas.</p> :
          <ul className="space-y-1 text-sm">{status.jobs.slice(-20).reverse().map((job) => <li key={job.episodeId}>
            {statuses[job.status] ?? job.status} · {job.label} · {job.episodeId !== "portable-demo" && job.episodeId !== "character-bank" ?
              <Link className="underline" href={"/episodes/" + job.episodeId}>{job.episodeId}</Link> : job.episodeId} · {new Date(job.at).toLocaleString()}
            {job.status === "pending" && <button className="ml-2 underline" onClick={() => void resumePending(job.episodeId)}>Retomar pendência</button>}
          </li>)}</ul>}
        {!!status.requests.length && <ul className="space-y-1 text-sm">{status.requests.map((request) => <li key={request.key}>
          {request.provider} · {request.episodeId} · {request.requestId ?? "Identificador indisponível"}{" "}
          <button className="underline" disabled={busy} onClick={() => void run("review-request", request.key)}>Revisar solicitação externa</button>
        </li>)}</ul>}
        <p className="text-sm text-muted">Confira o checkpoint e o histórico do provedor antes de retomar uma tarefa interrompida com custo externo.</p>
      </section>
    </div>
  );
}
