# Incremental implementation plan

This plan starts from documented assumptions, not a working implementation. **Do not implement all phases in one Codex run.** Prefer small commits with explicit real-device evidence.

## Phase 0 — Device control (already manually tested)

- [x] PowerShell lists the USB CD-ROM device and disc presence using `Get-CimInstance Win32_CDROMDrive`.
- [x] PowerShell `Shell.Application` ejects the tray for the correct drive letter.
- [ ] Verify identification by device identity rather than assuming a fixed drive letter.
- [x] Confirm audio-CD presence and empty-tray identification on the currently authorized PC/DW316. Empty CIM=False and independent TOC exit 1 were measured without extraction/ejection.
- [x] Confirm safe exclusion of a user-reported DVD after explicit permission/insertion: CIM media present, drive list exit 0, independent TOC exit 1/no actual audio tracks; no extraction. Actual data-CD identification remains untested. No Blu-ray test on DW316.

**Exit:** reproducible detection and eject commands on Olivia, with errors clearly distinguishable.

## Phase 1 — CLI ripping engine spike (quality policy A selected; adoption pending)

**Status (2026-12-29):** The user selected policy A: preserve uncorrected original output, require independent FLAC/TOC checks, and report external verification offset separately with disc-edge recovery unproven. Original 11-track audio passed at verification offset +6; native +6 short output is still failed and is not repaired. A new single-track boundary-stop trial completed normally after a stop request and suppressed the next track. Owned-PID forced termination retained observed audio/logs, but that target audio was already complete, so in-progress nonzero writing preservation was not proved. User listening found no perceived issue on the other tracks but reported track-9 playback/timer behavior in Windows Media Player. Local track-9/10 full decoding, TOC/STREAMINFO/PCM length and hashes are consistent; cause and playback-file identity remain unconfirmed. User reports no special GUI operation was needed. Authorized empty-tray diagnostics and a subsequently user-reported DVD are measured: DVD media present, independent TOC exit 1/no audio tracks; no extraction/content access. Actual data CD remains untested. Waiting for the user's next medium instruction. Final adoption remains open. No Phase 2 approval or implementation; no evidence of operation on Olivia.

See [candidate comparison and validation plan](PHASE1-RIPPING-ENGINE-SPIKE.md), [original device results](PHASE1-DEVICE-RESULTS.md), [failure/quality and offset results](PHASE1-FAILURE-QUALITY-RESULTS.md), [Console Ripper comparison](PHASE1-CUETOOLS-COMPARISON.md), [user decision brief](PHASE1-DECISION-BRIEF.md), [stop validation](PHASE1-STOP-RESULTS.md), [operator checklist](PHASE1-OPERATOR-CHECKLIST.md), [playback/media results](PHASE1-PLAYBACK-MEDIA-RESULTS.md), and [device test record template](PHASE1-DEVICE-RESULT-TEMPLATE.md).

- [x] Research Windows-native CLI candidates, documented maintenance/release information, official install sources and licensing evidence, including CUETools/CUERipper command-line feasibility and unresolved distribution/license checks.
- [x] Compare documented/source-level support for CD-DA enumeration, unattended CLI use, subprocess lifecycle, exit codes/logs, FLAC, error correction and optional AccurateRip; record gaps separately from device evidence.
- [x] Prepare manual validation steps and source-confirmed command examples; record exact executed arguments and profile snapshots separately from unexecuted plans.
- [x] Check the official portable package, binary version/signature, included dependencies/license documents, and recognition of the isolated named read-settings profile.
- [x] Manually run one track and a full **user-authorized** CD on DW316 to new local output directories; record successful process exit codes and logs.
- [x] Verify all 11 FLAC files by independent decoding and format/sample-count comparison with an independently read TOC; verify before/after TOC equality.
- [x] Compare track 1 with separate uncorrected reads: validated PCM MD5 and FLAC SHA-256 match. A later full +6-offset reread matches the original whole PCM after skipping its first 6 samples, but is 6 samples short overall; this is a failed length gate.
- [x] Record the user's Windows Media Player listening report and confirmation that generation required no special operation; later direct CLI probes also required no GUI actions.
- [ ] Review the track-9 report (ending/timer/restart-dependent behavior). Local file checks found no length/hash/decode defect evidence, but the exact played file and application cause are unconfirmed; do not mark all listening as passed.
- [x] Measure invalid inputs/output errors, internal timeout, external deadline, Ctrl+C, device release and safe retry. Detect truncated output by independent TOC length even when exit and FLAC decoding pass.
- [x] Measure authorized empty-tray preflight: CIM media absent, drive list exit 0, independent TOC exit 1/error in 0.044 s; no extraction, write or eject.
- [x] Perform user-authorized DVD read-only preflight after insertion report: CIM media present, list exit 0, independent TOC exit 1/no actual audio tracks in 0.038 s; no timeout, extraction, content listing/copy, playback, write or eject. User-reported medium and machine evidence are separate; do not infer exact DVD/data-CD physical type from the failure alone.
- [ ] Verify residual read-error detection with separately authorized problematic media; absent authorization remains a documented limitation.
- [x] Retain the original 11 empty temp files; prove manifest-backed, path-checked quarantine of an empty temp on a disposable copy without changing audio. The specific cause of the leftover files remains unproven.
- [x] Verify independent AR/CTDB behavior: original audio matches all 11 AR v2 tracks at verification offset +6; 0/-6 do not. Native read offset +6 is demonstrably applied and matches AR v2 without a verifier offset.
- [x] Execute the bounded track-11 +6-offset PCM WAV diagnostic: exit 0 in 33.313 seconds, valid RIFF PCM but 9,987,174 samples (6 short), exactly matching independently decoded corrected FLAC. Original 22 audio files unchanged.
- New WAV/mixed-CUE direct DB verification was not performed. Retain that limitation; do not request network permission or repeat DB queries for the same independently matching PCM as a next step.
- [x] Receive the user's selection of A via Dot and record it in SPEC §6.1. Preserve uncorrected output with full count/length checks and verification offset +6; explicitly accept unproven disc edges. Native +6 short output stays failed. This does not select the engine or authorize Phase 2.
- [x] Measure a non-Ctrl+C stop approach without weakening retention: single-track process naturally finishes after a stop request; no next track starts. Forced termination of the owned process retains completed audio, observed output/temp/logs; TOC and original 23 audio files stay intact. Independent checks distinguish valid-but-short timeout output and canceled jobs with complete individual audio.
- [ ] Review stop-preservation limitations before adoption: forced-stop target was already complete, so arbitrary nonzero in-progress file preservation remains unproven. Ctrl+C's destructive path is not the selected stop method. Crash/power-loss behavior remains untested. Unverified/nonmatching output stays retained and review-required without automatic publication.
- [x] Inspect official CUETools Console Ripper 2.2.6 package, bundled licenses, actual Usage, boundary/metadata/eject/cancel code paths. Positive-offset tail padding and lack of a confirmed offline CLI path prevent a qualifying device comparison under current constraints; partial-output finalization is unproven.
- [x] Map measured evidence to SPEC and present the A/B quality tradeoffs plus one consolidated operator checklist. Existing alternatives do not currently prove both edge recovery and interruption preservation.
- [ ] Await the user's next medium instructions; review playback-file identity, stop evidence and untested data-CD/problematic-disc limits before adoption. Empty-tray and authorized DVD tests are finished. No more drive calls or media changes until the next report; no repeated rips or open-ended candidate research.

**Exit:** proved extraction to local temporary FLAC files with zero GUI operations during execution, **or** a documented decision to change engine/approach. Do not proceed by inventing CLI flags. Normal/failure-path and accuracy evidence do not override the unresolved stored-length and retention gates. Application scaffolding requires the user's approval of the validated result per AGENTS.md.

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

- 2026-12-29: Scoped approvals under workspace-write enabled the remaining probes without Full access. Native +6 offset reread exposed a 6-sample final-track shortfall despite AR/CTDB matching. Preserve evidence, hold adoption/Phase 1 completion, and review boundary handling and partial-audio retention before choosing the next experiment. No Phase 2 or persistence started.

- 2026-12-29: Final-track WAV reproduced the +6 boundary shortfall, so do not repeat the same full-disc rip or treat it as a FLAC-only encoder defect. Keep adoption blocked; inspect an alternative candidate's boundary/retention behavior before designing another device comparison. No inferred tail padding, implementation, or publication.

- 2026-12-29: Console Ripper help-only probe succeeded without CD extraction. Do not execute its unconditional metadata lookup or zero-padding path as a cure for the missing tail. Keep adoption pending; prepare an official-capability inquiry or identify another documented CLI route before any further device comparison. No metadata/network permission expansion requested.

- 2026-12-29: Pause new reads, network-permission requests and supplier inquiries while the user chooses the quality threshold in PHASE1-DECISION-BRIEF.md. SPEC does not explicitly require absolute offset/lead-out overread, but no-truncation at reference-aligned edges is unproven. A quality choice alone does not resolve retention/error/media gates or authorize Phase 2. No SPEC change made.

- 2026-12-29: User explicitly selected A via Dot. Updated SPEC without weakening retention. Boundary stop completed in 65.137 s after a request at 3.157 s; forced stop at 37.367 s preserved files but target audio already matched the full baseline, a limitation explicitly recorded. Keep adoption/Phase 1 completion pending operator checks and review; A is not Phase 2 approval.

- 2026-12-29: Recorded user listening/GUI feedback. Track 9 has 11,129,664 decoded samples (252.373333 s), matching TOC/STREAMINFO/PCM MD5; final 1.661 s are zero-valued, with no measured terminal boundary jump into track 10. This does not establish a player cause. Empty-tray test was separately authorized and completed; pause before the next medium.

- 2026-12-29: User inserted a DVD for the authorized read-only identification test. DW316 F: media stayed present; libdiscid returned exit 1/no actual audio tracks in 0.038 s. Safely excluded before extraction, with no content access or eject. Physical DVD type is user-reported, not independently proved. Stop and await the next medium instruction; policy A and adoption hold unchanged.
