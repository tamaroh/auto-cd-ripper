# Incremental implementation plan

This plan starts from documented assumptions, not a working implementation. **Do not implement all phases in one Codex run.** Prefer small commits with explicit real-device evidence.

## Phase 0 — Device control (already manually tested)

- [x] PowerShell lists the USB CD-ROM device and disc presence using `Get-CimInstance Win32_CDROMDrive`.
- [x] PowerShell `Shell.Application` ejects the tray for the correct drive letter.
- [ ] Verify identification by device identity rather than assuming a fixed drive letter.
- [ ] Confirm detection with audio CD inserted, no disc, and non-audio disc.

**Exit:** reproducible detection and eject commands on Olivia, with errors clearly distinguishable.

## Phase 1 — CLI ripping engine spike (next)

- [ ] Research maintained Windows-native CLI ripping options (including CUETools/CUERipper command-line feasibility; do not assume it exists); evaluate licensing/install source.
- [ ] Check correct CD-DA track enumeration, unattended CLI support, safe subprocess lifecycle, meaningful exit codes and logs, FLAC output, error correction and optional AccurateRip reports.
- [ ] Run on DW316 with one **user-authorized** standard audio CD.
- [ ] Verify number of tracks, playback, FLAC decodability, logs, duration and any available independent verification result.
- [ ] Document exact commands, versions and caveats; select engine or explain blocker.

**Exit:** proved extraction to local temporary FLAC files with zero GUI operations during execution, **or** a documented decision to change engine/approach. Do not proceed by inventing CLI flags.

## Phase 2 — TypeScript CLI MVP

- [ ] Initialize Node LTS + TypeScript strict + Vitest; provide documented run/test commands.
- [ ] Wrap tested rip engine and device PowerShell in adapters, using `spawn`/`execFile` safely.
- [ ] Manual `rip` command with staging output, clear progress, explicit success/failure.
- [ ] Unit tests with mocked process/device APIs; manual integration test with DW316.
- [ ] No automatic ejection, watcher, SMB publish or service installation until these stages are proven.

**Exit:** manual command converts one CD into valid staged FLAC files without GUI.

## Phase 3 — Identification and tagging

- [ ] Prove audio CD TOC / MusicBrainz Disc ID support; confirm ID with MusicBrainz lookup.
- [ ] Fetch metadata with descriptive User-Agent, backoff and rate limiting; support ambiguous and missing matches.
- [ ] Retrieve art when allowed; apply FLAC tags/cover art; test Japanese and compilation naming.
- [ ] Preserve successful audio when online services fail, with review-required state.
- [ ] Test no accidental metadata guessing or path escaping.

**Exit:** known CD gets correct tags and folder structure; unknown CD remains intact and reviewable.

## Phase 4 — Publication to Olivia-server

- [ ] Verify exact UNC path for `/srv/music`, user access and account rights; do not rely on mapped drive letters for unattended jobs.
- [ ] Check free space, conflict policy and destination behavior.
- [ ] Stage copies outside scanned directory when possible, verify checksums, atomically rename on same target filesystem when feasible.
- [ ] Confirm Navidrome picks up completed album (via existing scan behavior) and Ampsonic plays it.
- [ ] Test SMB disconnection and retries with no data loss or partial published albums.

**Exit:** one tagged, validated album reaches Navidrome safely.

## Phase 5 — Unattended workflow

- [ ] Persist jobs and transitions; idempotency and single-job-per-drive coordination.
- [ ] Poll/subscribe to insertion events safely; debounce and reject non-audio discs.
- [ ] Chain ripping, metadata, tagging, staging, publication, and ejection with consistent error paths.
- [ ] Add operator-readable notifications, with Slack as optional future channel.
- [ ] Test dirty reboots, repeated insertion, eject failure and disc removal.

**Exit:** repeatedly insert different discs with zero GUI interaction on healthy runs; all errors stay auditable.

## Phase 6 — Operations and documentation

- [ ] Install using Task Scheduler under a restricted appropriate Windows account with network-share access.
- [ ] Verify automatic startup after reboot and behavior when desktop session is locked/unlogged.
- [ ] Document backup/recovery, log rotation, staging cleanup policy, disk space monitoring and safe uninstall.
- [ ] Document configuration and setupWindows integration separately; no credentials in Git.
- [ ] Optional notifications and better operational reporting after core stability is established.

**Exit:** unattended restartable operation with an operator runbook and rollback procedure.

## Decision log

- 2026-12-29: Windows-native rather than Linux passthrough; physical drive control already validated in PowerShell.
- 2026-12-29: TypeScript + Node.js + PowerShell + Vitest chosen for familiarity, maintainability, testability. Python not required.
- 2026-12-29: Existing music not overwritten; FLAC preferred; external ripper choice pending evidence.
- 2026-12-29: Keep code empty initially; Codex begins with a ripping-engine technical spike.
