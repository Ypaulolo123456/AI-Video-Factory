# SPEC-001 · AI Video Factory Portable

The target is a private Windows x64 distribution that runs the existing Studio
and local production pipeline from a movable folder. A user opens
`AI Video Factory.exe`, uses the Studio, saves and exits, and can move the
entire closed folder to another Windows computer.

The recovery point is upstream v0.7.8
(`4460b0f5e23cccb80ee417e25519dbd92057a678`). Implementation and validation
take place in the existing Orca worktree on `feature/spec-001-portable`.

| Phase | Delivery surface |
| --- | --- |
| 01 | Architecture and dependency audit |
| 02–04 | Relocatable paths, pinned Windows runtime and tools, Electron executable |
| 05 | Hardware inventory and automatic or selected runtime limits |
| 06–09 | Existing filesystem store, portable queue, stage and take checkpoints, shutdown and recovery |
| 10–11 | Encrypted provider vault and Portable System controls |
| 12–13 | Manifest-based backup and restore, loopback authentication, path checks, process and instance ownership |
| 14–15 | Reproducible build and observed functional validation |

Acceptance requires an actual Windows executable, a functional Studio and a
completed render with its bundled tools, persistent data after relocation and
restart, an interrupted production that can resume, and a verified safe
shutdown. A second computer is a distinct validation scenario. Hosted
operation, account orchestration, publishing, new production agents, other
operating systems and Studio redesign are outside this specification.

## Runtime and storage contract

- Keep the runtime, media tools, browser, fonts, app and current user data
  with the distribution. Resolve the path from the executable and support
  spaces, accents, other drive letters and writable removable media.
- Preserve the existing visual identity and production pipeline, including
  local episode state, source media, approvals, financial records and
  partial production checkpoints. Keep Docker, administrator rights and
  globally installed tools out of the basic startup path.
- Inventory the host's CPU, memory, GPU, storage and media capabilities.
  Select an automatic or user-selected economic, balanced or performance
  profile. Adjust resource limits without changing quality, resolution,
  provider model or configured budget. Report hardware capability separately
  from hardware detected.
- Use real startup and shutdown stages, block concurrent use of the same
  data and supervise only the processes owned by the current application.
  Restrict Studio and sensitive operations to the local desktop session.
- Save at productive boundaries. On interruption, keep completed results,
  report suspect files and preserve known provider request identifiers.
  Resume the smallest supported unit. Unknown billable outcomes require a
  reconciliation step before another chargeable request.
- Keep portable provider keys under an authenticated, password-based
  encryption scheme. Preserve official sign-in boundaries for credentials
  tied to another application, account or computer.
- Expose hardware, service, integrity, checkpoint, backup and recovery
  information in Portable System. Its settings, backup, restore, folder and
  exit controls must invoke actual operations.
- Back up idle data with checksummed manifests and a user-selectable
  destination. Support restoring settings, projects or both, and protect the
  previous installation during updates and migration. A backup on the same
  device does not protect against loss of the device.

## Validation requirements

Exercise a clean launch, a moved copy, independence from global programs,
episode persistence, interruption and checkpoint recovery, Escape and
window-close confirmation, process cleanup, and simultaneous startup with
the same data. Use isolated demonstration media and no paid API calls. Record
the second Windows computer separately and leave its scenario pending when
no independent machine is available.

Keep all source work, audit notes and local commits on the dedicated Orca
branch. Do not merge, push, publish, copy existing credentials or overwrite
original production data as part of the delivery.
