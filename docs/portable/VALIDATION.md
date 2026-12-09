# Portable validation

The validation uses synthetic assets and an isolated demonstration data
directory. Provider generation and account sign-in are excluded from local
homologation. The original checkout and its configuration stay separate.

Windows 11 Pro x64 was tested with an Intel Core i3-9100F, 23.9 GiB RAM and
AMD Radeon RX 580. The distribution was built from the isolated branch with
`pnpm portable:build`. Startup opened the original Studio in an Electron
window from a directory containing spaces and accents, with a system-only
PATH. The selected loopback port returned HTTP 403 to an unauthenticated
request outside the desktop window. The hardware profiler chose Balanced.

The packaged CLI independently produced a 9.8-second MP4 with 294
1920×1080 H.264 frames and AAC audio. The packaged FFprobe inspected the
actual file. The render audit reported zero findings and the episode reported
zero agent spend. This CLI run used bundled Node, FFmpeg, FFprobe, Chrome
Headless Shell and Remotion with the system PATH stripped of development tools.

The broader regression run reported 2765 passed and two skipped tests. The
portable file tests separately verified AES-GCM authentication and relocation,
content deduplication, checksum rejection, previous-state retention during
restore and interrupted worker journal recovery.

## Desktop acceptance run

`node scripts/validate-portable.mjs "dist/portable/AI Video Factory" "dist/portable-validation/acceptance"`
ran the packaged executable. The test harness used Chromium DevTools over a
temporary loopback port for observations and controls. A regular launch does
not require debugging flags.

| Scenario | Observed result |
| --- | --- |
| A · Startup | The actual desktop window opened Studio 0.7.8. The bundled backend selected port 60387 and reported ready. |
| B · Relocation | A complete closed copy opened at `P:\SSD portátil São João #1` using a temporary Windows drive alias. The new Studio selected port 51393 and served the saved video with HTTP 206. |
| C · Independence | The desktop and rendering workers used bundled tools with a Windows system-only PATH. The alternate drive launched Studio without traversing the development directory. |
| D · Persistence | The recovered episode rendered, survived a clean exit and remained available in the relocated copy. Its portable `state.json` stored a relative MP4 path. |
| E · Interruption | The test ended the desktop process while the real demo was in the render stage. The process tree was reclaimed. Startup showed recovery and resuming completed the MP4 while retaining the original timeline checkpoint timestamp. |
| F · Shutdown | Escape opened the confirmation. Cancel kept the Studio running. Save and exit recorded a clean session and left zero executable processes in the isolated installation. |
| G · Concurrency | A second process using the same data exited cleanly while the first Studio kept serving on its original port. |
| H · Second Windows host | Pending. The alternate drive was on the same Windows computer. No independent host, physical SSD removal or power-loss test was performed. |

The actual desktop backup held 29 checksummed objects, including the rendered
MP4. The separate restore test used real files on this Windows machine.
The copied installation also completed a second local render from the
directory containing spaces, accents and `#`. Its bundled FFprobe reported
9.8 seconds and the pipeline reported zero agent spend.
`pnpm typecheck` passed on the final source, along with 52 focused regression
tests and three portable persistence tests. No paid API calls were used.
The bundled Node completed an independent verification of all 57,602 entries
in the delivery manifest. The delivery's data and configuration directories
were empty after validation of the separate copies.

The local acceptance report and captured windows are under
`dist/portable-validation/acceptance/`. The original checkout stayed on
`main` with a clean Git status. Live authentication, different GPU drivers,
forced exit after a hung provider and file integrity under physical drive
failure remain outside the observed test cases.
