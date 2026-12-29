# Codex implementation guide

Phase 1 and Phase 2 are approved; PR #3 was squash-merged at `229d000c9e67d2edf700003c591b25358982ac9b` on 2026-12-29. The user explicitly approved Phase 3 via Dot (approximately 21:25 JST). Dot reviewed PR #4 726860d and relayed continued work on 2026-12-30: bind completed source/independent-validation jobs to a separate private metadata job and test the CLI entrypoint using fake transport/invented data/synthetic non-music only. The normal metadata CLI must remain sealed before input reads/network pending review. No real network activity, existing real-audio reads, metadata queries, artwork fetching, tag writes or optical actions. Read README, SPEC and PLAN. Use TypeScript / Node.js / PowerShell / Vitest, not Python. Phase 4/publication/ejection/services/persistent settings/Full access/main writes/merge remain unauthorized.

Keep the Phase 2 local closeout and quality policy A: fresh AR/CTDB not-run, overall review-required/exit 2, no publication. Metadata resolution cannot change those states. See `docs/PHASE2-CLOSEOUT.md`; its final draft-review state is historical following the authorized PR #3 merge.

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
- freaccmd 1.1.7 normal extraction and independent checks were measured on the currently authorized Windows PC/DW316. Conditional adoption preserves uncorrected output, explicit verification offset and unproven disc edges. Actual data CD/problem media, arbitrary partial-write interruption and track-9 player cause remain unverified. See the Phase 1 closeout and PLAN approval record.
- Navidrome already runs on a Linux VM with `/srv/music` and an SMB-based file-sharing workflow, but the exact Windows share path and permissions for the unattended account must be verified.

## Current task for Codex

Implement only the small metadata CLI/private-job binding slice. Require explicit pinned request, independent TOC/manifest/source hash correspondence and unchanged original jobs. Store response evidence only in a separate new private job; keep errors/partial evidence and reject incomplete/mixed inputs. Test shared-root MusicBrainz lease/rate, duplicate claims, cancel/deadline, unknown closure retention and local path/link checks. All transport calls must be injected fakes; no flag/environment opens native HTTPS from the normal CLI. Record bounded guarantees and Windows privacy/reparse/clock/recovery limits. Preserve strict metadata resolution and Phase 2 quality/retention. Update draft PR #4 and stop for review before real metadata/tag tests.

See `docs/PLAN.md` for phase acceptance criteria and `docs/SPEC.md` for desired behavior.

