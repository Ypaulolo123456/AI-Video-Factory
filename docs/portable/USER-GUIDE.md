# Using AI Video Factory Portable

1. Copy the complete `AI Video Factory` folder to your SSD. Use a Windows
   filesystem that supports files larger than 4 GB for video production.
2. Open `AI Video Factory.exe` from the copy. The folder must be writable.
3. Use the Studio as usual. Open **Portable System** to inspect hardware,
   choose a performance profile, diagnose media support or run the local
   demonstration. The demonstration generates images and audio locally, then
   renders an MP4 through the normal production renderer.
4. Configure supported provider keys in **Portable System**. Keep the master
   password separately. Unlock the vault after restarting. Claude Code or
   external ACP sign-in remains under the relevant provider. Local services
   and optional model files may need setup on the destination.
5. Use **Save and exit** in Portable System, close the main window or press
   Escape outside an active control to open the confirmation. Wait for
   Windows to close the application before using safe removal.

Move the whole closed directory, especially hidden `.data` and `config`.
Keep the SSD attached throughout an active session. Choose a separate drive
in **Backup and restore** to protect against failure or loss of the SSD.

For existing local data, close both applications and copy the previous
`.data` into a new portable installation with an empty `.data` only after
making an independent backup. The layout is the same. Keep old data intact,
verify that projects and assets open in the copy, and enter supported keys
through the vault. The desktop build does not load legacy `.env` files.
Hosted PostgreSQL, S3 and Trigger.dev installations require a separate export
and migration.
