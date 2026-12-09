# Portable implementation

The original Studio routes remain the application surface. Desktop mode adds
one menu item and a live Portable System page. The launcher resolves its own
location, verifies the component manifest, checks the preceding session,
computes runtime limits and starts the compiled Studio with the bundled Node.
Windows assigns the backend and its descendants to a kill-on-close job before
the server starts. The Studio binds to an operating-system-selected loopback
port and verifies a per-session authentication value for every request.

Production continues in separate CLI processes. Portable mode puts Studio
jobs through a file-backed scheduler, preserves pending work, and requests
cooperative stops on shutdown. The episode repository, state format, asset
keys, financial ledger and render staging stay in `.data`. Render chunks
stay beside the episode as before. The main process owns the provider vault.
Credentials pass in memory to the controlled backend and worker processes.
Portable exports persist relative output identities and resolve them against
the active episode directory. Legacy absolute export paths are reattached to
their canonical local episode directory when loaded in desktop mode.

| Source area | Responsibility |
| --- | --- |
| `portable/main.mjs`, `preload.cjs`, `progress.*` | Window, lifecycle, trusted UI bridge and progress |
| `portable/PortableHost.cs`, `backend.mjs`, `worker-queue.mjs` | Windows process ownership, authenticated Studio server, scheduling |
| `portable/files.mjs`, `backups.mjs`, `vault.mjs`, `hardware.mjs` | Portable paths, verified backup/restore, credentials, hardware |
| `apps/studio/src` | Portable System, worker integration, offline demonstration and queued work |
| `apps/cli/src/index.ts`, `packages/pipeline/src/pipeline.ts`, `packages/video/src/render.ts` | Cooperative stop and runtime limits at existing execution boundaries |
| `packages/storage/src/index.ts`, `packages/media-gateway/src` | Portable path and durability checks, external request records |
| `scripts/build-portable.mjs`, workspace manifests | Bundled executable and dependency assembly |
