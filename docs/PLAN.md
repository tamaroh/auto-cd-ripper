# Incremental implementation plan

This plan starts from documented assumptions, not a working implementation. **Do not implement all phases in one Codex run.** Prefer small commits with explicit real-device evidence.

## Phase 0 — Device control (already manually tested)

- [x] PowerShell lists the USB CD-ROM device and disc presence using `Get-CimInstance Win32_CDROMDrive`.
- [x] PowerShell `Shell.Application` ejects the tray for the correct drive letter.
- [ ] Verify identification by device identity rather than assuming a fixed drive letter.
- [ ] Confirm detection with audio CD inserted, no disc, and non-audio disc.

**Exit:** reproducible detection and eject commands on Olivia, with errors clearly distinguishable.

## Phase 1 — CLI ripping engine spike (one-disc extraction validated; adoption pending)

**Status (2026-12-29):** freaccmd 1.1.7 on the user's currently authorized Windows PC and DW316 extracted all 11 tracks. Independent FLAC decoding and TOC sample-count checks passed for every track; track 1 matched a separate read. AccurateRip was disabled for this isolated trial. Listening, explicit confirmation of zero GUI intervention, failure/lifecycle tests and the adoption decision remain open. This is not proof of operation on Olivia.

See [candidate comparison and validation plan](PHASE1-RIPPING-ENGINE-SPIKE.md), [device validation results](PHASE1-DEVICE-RESULTS.md), and [device test record template](PHASE1-DEVICE-RESULT-TEMPLATE.md).

- [x] Research Windows-native CLI candidates, documented maintenance/release information, official install sources and licensing evidence, including CUETools/CUERipper command-line feasibility and unresolved distribution/license checks.
- [x] Compare documented/source-level support for CD-DA enumeration, unattended CLI use, subprocess lifecycle, exit codes/logs, FLAC, error correction and optional AccurateRip; record gaps separately from device evidence.
- [x] Prepare manual validation steps and source-confirmed command examples; record exact executed arguments and profile snapshots separately from unexecuted plans.
- [x] Check the official portable package, binary version/signature, included dependencies/license documents, and recognition of the isolated named read-settings profile.
- [x] Manually run one track and a full **user-authorized** CD on DW316 to new local output directories; record successful process exit codes and logs.
- [x] Verify all 11 FLAC files by independent decoding and format/sample-count comparison with an independently read TOC; verify before/after TOC equality.
- [x] Compare track 1 with a separate read: validated PCM MD5 and FLAC SHA-256 match. Other tracks have not been read twice.
- [ ] Confirm playback/listening and that no GUI intervention was required during extraction.
- [ ] Verify engine failure reporting, timeout/cancel, device release and safe retry on the real device; validate detection of residual read errors and incomplete output.
- [ ] Investigate 11 retained zero-byte FLAC temp files and document safe cleanup without losing evidence.
- [ ] Verify read-offset/AccurateRip behavior or explicitly decide whether unverified extraction is acceptable; do not infer CD accuracy from FLAC decoding.
- [ ] Complete the remaining evidence and select an engine or explain the blocker.

**Exit:** proved extraction to local temporary FLAC files with zero GUI operations during execution, **or** a documented decision to change engine/approach. Do not proceed by inventing CLI flags. The current normal-path result alone does not close the remaining quality/lifecycle gates. Application scaffolding requires the user's approval of the validated result per AGENTS.md.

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

- 2026-12-29: Phase 1 candidate research and validation plan documented; freaccmd is the first device-test candidate. DW316 extraction, quality verification and final engine selection remain pending. No application implementation or unattended setup started.
- 2026-12-29: User authorized testing on the current Windows PC with DW316 rather than Olivia. One-track and full 11-track normal-path extraction passed independent FLAC/TOC checks; track 1 reread matched. Engine adoption, remaining quality/lifecycle tests and Phase 2 approval remain pending.
