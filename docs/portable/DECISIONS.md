# Portable design decisions

- Electron uses the compiled Studio in an isolated Chromium renderer with a
  narrow preload bridge. The desktop window meets Studio browser requirements
  without a preinstalled WebView runtime. A separately bundled Node runs
  Next.js and the existing CLI under their supported ABI. Tauri would still
  need the Node and media sidecars and a WebView2 deployment strategy.
- Studio retains the file store and JSONL ledger. SQLite remains the existing
  local mutex for compare-and-swap. A new storage database would require
  migrating authoritative state and media identities.
- Chromium for the GUI and Chrome Headless Shell for Remotion solve separate
  runtime roles. The Remotion renderer keeps its software WebGL fallback.
  FFmpeg codec availability, a successful hardware encode probe and GPU
  presence are distinct facts. Output codec, resolution and editorial settings
  remain controlled by the original pipeline.
- Async provider outcomes use a conservative manual reconciliation boundary.
  Credentials use AES-256-GCM with independently generated nonce and salt and
  a scrypt-derived key. Host account sign-ins remain provider-managed.
- Backups are content-addressed and are made with the scheduler paused. Restore
  copies verified objects to staging before it changes live data. Updates use
  an independent distribution with a verified backup and rollback folder.
