# Codex implementation guide

This repository is **design-only** at the moment. Read `README.md`, `docs/SPEC.md`, and `docs/PLAN.md` before writing code. The user has chosen **TypeScript / Node.js / PowerShell / Vitest**, not Python.

## Goal and constraints

Build a native Windows unattended audio-CD ingestion orchestrator for Dell DW316 (USB). Insert CD → identify → accurately rip to FLAC → tag/artwork → safely publish to an SMB-backed Navidrome library on Ubuntu (Olivia-server) → eject and report outcome. No GUI needed on the normal path; errors must be recoverable.

**Do not silently invent or declare a ripping engine.** The first implementation task is a documented spike comparing available, legitimate Windows command-line ripping engines for reliable audio-CD extraction, machine-readable errors, timeout handling, FLAC output, and optional AccurateRip verification. Validate availability, license, unattended behavior, and real device operation. Avoid writing a CD-DA extraction implementation from scratch.

## Development discipline

1. Implement only one phase from `docs/PLAN.md` at a time; report test results and unresolved issues after each phase.
2. For first spike, invoke the selected engine **manually** on a test CD; do not turn on a background watcher or Task Scheduler yet.
3. Favor small, well-separated modules: `drive`, `ripping`, `metadata`, `tagging`, `storage`, `orchestration`, `notifications`.
4. Use TypeScript strict mode; Node.js LTS; test with Vitest. Separate pure business logic from real drive, network, file system, and process adapters.
5. Prefer Node built-ins for filesystem/process/network, PowerShell for Windows device operations; avoid unnecessary dependencies.
6. Implement safe subprocess invocation (argument arrays, no untrusted shell interpolation), explicit timeouts, abort/cancel, exit status and structured logs. Never assume an exit code alone guarantees a valid rip.
7. Adhere to MusicBrainz and Cover Art Archive usage terms and rate limits; set a descriptive User-Agent; distinguish missing or ambiguous metadata from ripping failure.
8. Never silently overwrite existing music, discard unverified rip results, publish partial albums, or lose files when SMB is unavailable. Persist a minimal job journal, retry recoverable failures, and support idempotent restarts.
9. Use temp/staging directories on the destination filesystem before atomic rename when feasible; do not assume an SMB copy is atomic. Verify final transfers and ensure Navidrome sees only completed albums.
10. Keep secrets and environment-specific shares out of Git. Provide example configuration only; default to dry-run or harmless behavior where appropriate.
11. No real audio files, copyrighted cover images, credentials, or system-specific personal data in committed fixtures.
12. When commands touch Windows drive/Task Scheduler/SMB, request the user's go-ahead before making persistent system changes. Never auto-format, delete, or overwrite a library.
13. Maintain docs and tests alongside behavior changes. Clearly mark assumptions and verified observations.

## Known empirical facts

- Dell DW316 is USB connected to Windows.
- The user confirmed that PowerShell's `Get-CimInstance Win32_CDROMDrive` produced expected state and `Shell.Application` `InvokeVerb("Eject")` ejected the disc.
- No rip engine has yet been proven on this drive. Physical drive detection in Windows does **not** prove Hyper-V/WSL pass-through, AccurateRip, nor unattended FLAC extraction.
- Navidrome already runs on a Linux VM with `/srv/music` and an SMB-based file-sharing workflow, but the exact Windows share path and permissions for the unattended account must be verified.

## Initial task for Codex

Research and trial a CLI ripping engine on Windows for one non-protected audio CD using DW316. Record installation/licensing/source, command-line invocation, tracks/FLAC integrity, failure reporting, and cleanup. Only after the user approves the result, scaffold the TypeScript app and Vitest tests for orchestrating that validated command.

See `docs/PLAN.md` for phase acceptance criteria and `docs/SPEC.md` for desired behavior.
