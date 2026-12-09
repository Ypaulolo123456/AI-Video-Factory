# Saving, interruptions and recovery

Studio stores authoritative episode state as files. It records completed
stages and saves durable results during media production. Existing render
chunks use content identities and are reused when they match the episode.
Interrupted workers are detected from the session and worker journals. On
the next startup, Portable System shows the previous session, last checkpoint
and any suspicious partial files it finds. Inspect the recovery notice and
resume from the episode's existing action. Pending tasks that never started
can be explicitly requeued in Portable System.

Saving and exiting pauses dispatch, gates Studio writes, requests cooperative
checkpoints, flushes the queue and closes the backend. Windows reclaims that
instance's render browsers and subprocesses when its job closes. If a worker
cannot reach a checkpoint in the allowed time, the confirmation offers more
time or a forced exit. Review the next launch before retrying an interrupted
paid operation.

External media generation can be accepted before the application receives a
response. The portable request journal retains the provider and submission ID
when exposed by the provider. An uncertain request blocks another matching
attempt. Review the outcome and billing in the provider console before using
**Review external request** to release it. Automatic retrieval for every
provider and recovery of the exact state of external agents are outside the
verified recovery contract.

Backups capture idle Studio data as manifests and deduplicated SHA-256 objects.
Keep the manifest with its sibling `avf-blobs` folder. Restore checks every
selected file, stages it, creates a pre-restore backup and journals the folder
replacement. The previous folders are preserved under `backups`. If the
SSD is physically disconnected during a write, preserve the disk and backup
before repair. File and directory atomicity vary by filesystem and cannot
guarantee recovery from interrupted hardware writes.
