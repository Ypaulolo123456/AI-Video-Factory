import { execFile } from "node:child_process";
import { statfs } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const GiB = 1024 ** 3;
export const profiles = ["automatic", "economy", "balanced", "performance"];
const tool = (exe, args) => exec(exe, args, { windowsHide: true, timeout: 12000, maxBuffer: 2 * 1024 ** 2 });

export class HardwareProfiler {
  async scan(paths) {
    const powershell = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const script = "@{cpu=@(Get-CimInstance Win32_Processor | Select-Object NumberOfCores); gpu=@(Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion)} | ConvertTo-Json -Compress";
    const [deviceInfo, storage, encoders, decoders, hw] = await Promise.all([
      tool(powershell, ["-NoProfile", "-NonInteractive", "-Command", script]).then((result) => JSON.parse(result.stdout)).catch(() => ({})),
      statfs(paths.root),
      tool(paths.ffmpeg, ["-hide_banner", "-encoders"]),
      tool(paths.ffmpeg, ["-hide_banner", "-decoders"]),
      tool(paths.ffmpeg, ["-hide_banner", "-hwaccels"]),
    ]);
    const cpu = os.cpus();
    return {
      os: os.version(), arch: os.arch(), processor: cpu[0]?.model ?? "Unknown",
      cores: deviceInfo.cpu?.reduce((total, chip) => total + chip.NumberOfCores, 0) ?? null,
      threads: os.availableParallelism(), ram: os.totalmem(), freeRam: os.freemem(),
      gpu: (deviceInfo.gpu ?? []).map((item) => ({ name: item.Name, vram: item.AdapterRAM || null, driver: item.DriverVersion })),
      disk: storage.bsize * storage.bavail, type: storage.type,
      encoders: encoders.stdout.split(/\r?\n/).filter((line) => /^ [VAS][A-Z.]{5} /.test(line)).map((line) => line.trim().split(/\s+/)[1]),
      decoders: decoders.stdout.split(/\r?\n/).filter((line) => /^ [VAS][A-Z.]{5} /.test(line)).map((line) => line.trim().split(/\s+/)[1]),
      accelerationMethods: hw.stdout.split(/\r?\n/).slice(1).filter(Boolean),
      hardwareEncode: "not-probed",
    };
  }

  async probeEncoding(paths, hardware) {
    const candidates = ["h264_amf", "h264_qsv", "h264_nvenc"].filter((name) => hardware.encoders.includes(name));
    const results = await Promise.all(candidates.map((name) => tool(paths.ffmpeg, [
      "-v", "error", "-f", "lavfi", "-i", "color=size=320x240:rate=30", "-frames:v", "2", "-c:v", name, "-f", "null", "-",
    ]).then(() => ({ name, usable: true }), () => ({ name, usable: false }))));
    return { ...hardware, hardwareEncode: results };
  }
}

export class RuntimeOptimizer {
  select(hardware, requested, glUsable) {
    const capacity = Math.min(hardware.ram / GiB, hardware.freeRam / GiB * 1.6);
    const recommended = capacity < 8 || hardware.threads < 4 ? "economy" :
      capacity >= 24 && hardware.threads >= 10 ? "performance" : "balanced";
    const profile = requested === "automatic" ? recommended : requested;
    const level = { economy: 1, balanced: 2, performance: 3 }[profile];
    return {
      requested, profile,
      workers: Math.min(level, Math.max(1, Math.floor(hardware.freeRam / (3 * GiB)))),
      concurrency: Math.min(level + (level === 3 ? 1 : 0), Math.max(1, Math.floor(hardware.threads / 2))),
      encoderThreads: Math.min(level + 1, hardware.threads),
      heapMb: Math.max(384, Math.min(level * 1024 + 1024, Math.floor(hardware.freeRam / 1024 ** 2 / 3))),
      videoCache: Math.max(128 * 1024 ** 2, Math.min(level * 512 * 1024 ** 2, Math.floor(hardware.freeRam / 8))),
      browserProcesses: 1,
      gl: glUsable && profile !== "economy" ? "angle" : "swangle",
    };
  }
}
