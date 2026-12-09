# Building and updating the private Windows distribution

On a Windows x64 development machine, install the pinned workspace
dependencies and run the distribution command from this repository.

```powershell
pnpm install --frozen-lockfile
pnpm portable:build
```

The build uses Node, pnpm and the Windows .NET Framework compiler on the
development machine. The build retrieves pinned Electron, Node, FFmpeg and
Chrome archives over HTTPS and checks each SHA-256 before extraction.
`dist/portable-cache` holds reusable downloads. The build runs Next's
production compiler, stages production dependencies and materializes pnpm
and Next junctions so the result can move between directories and volumes.
The result is `dist/portable/AI Video Factory/`. Both Chromium engines,
Node, media tools, Remotion's native compositor and Fontsource assets travel
with the application. Desktop startup uses the packaged tools and neither
reinstalls packages nor rebuilds the Studio. The launcher checks the desktop,
native binaries, bundled tools and key server files before startup. **Check
integrity** in Portable System verifies the complete manifest.

Third-party terms and corresponding-source references are under `licenses`
and alongside the bundled tools and npm packages. The assembled executable
is not signed by the project. Windows may display its unsigned application
prompt. The file manifest detects corruption and accidental changes. It is
stored locally and is not a signed provenance statement.

## Update procedure

Create and verify a backup from the running version, then close it. Extract
the new build into a separate directory. Copy `.data` and `config` from
the closed previous version, or restore a verified backup in the new version.
Copy the closed `cache/studio` profile if you need local Studio browser
preferences. Keep the previous folder until the new version opens old
episodes and can export. The builder preserves a previous output under a
distinct directory if its default output already exists.
