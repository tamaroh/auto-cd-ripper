# Incremental implementation plan

This plan starts from documented assumptions, not a working implementation. **Do not implement all phases in one Codex run.** Prefer small commits with explicit real-device evidence.

## Phase 0 — Device control (already manually tested)

- [x] PowerShell lists the USB CD-ROM device and disc presence using `Get-CimInstance Win32_CDROMDrive`.
- [x] PowerShell `Shell.Application` ejects the tray for the correct drive letter.
- [ ] Verify identification by device identity rather than assuming a fixed drive letter.
- [x] Confirm audio-CD presence and empty-tray identification on the currently authorized PC/DW316. Empty CIM=False and independent TOC exit 1 were measured without extraction/ejection.
- [x] Confirm safe exclusion of a user-reported DVD after explicit permission/insertion: CIM media present, drive list exit 0, independent TOC exit 1/no actual audio tracks; no extraction. Actual data-CD identification remains untested. No Blu-ray test on DW316.

**Exit:** reproducible detection and eject commands on Olivia, with errors clearly distinguishable.

## Phase 1 — CLI ripping engine spike (approved closed; conditional freaccmd adoption)

**Status (2026-12-29):** The user explicitly approved PR #2 merge, Phase 1 closure, conditional freaccmd 1.1.7 adoption under policy A, and Phase 2 start via Dot. PR #2 was squash-merged at `6566669eb42b19d0190d3c6b0ef64a1361c33763`; the GitHub main/PR state was independently confirmed. All carried risks in the closeout remain unverified, not waived. No Phase 3, auto-eject, watcher, service, SMB or further merge approval was given.

See [candidate comparison and validation plan](PHASE1-RIPPING-ENGINE-SPIKE.md), [original device results](PHASE1-DEVICE-RESULTS.md), [failure/quality and offset results](PHASE1-FAILURE-QUALITY-RESULTS.md), [Console Ripper comparison](PHASE1-CUETOOLS-COMPARISON.md), [user decision brief](PHASE1-DECISION-BRIEF.md), [stop validation](PHASE1-STOP-RESULTS.md), [operator checklist](PHASE1-OPERATOR-CHECKLIST.md), [playback/media results](PHASE1-PLAYBACK-MEDIA-RESULTS.md), [closeout recommendation and residual risks](PHASE1-CLOSEOUT-RECOMMENDATION.md), and [device test record template](PHASE1-DEVICE-RESULT-TEMPLATE.md).

- [x] Research Windows-native CLI candidates, documented maintenance/release information, official install sources and licensing evidence, including CUETools/CUERipper command-line feasibility and unresolved distribution/license checks.
- [x] Compare documented/source-level support for CD-DA enumeration, unattended CLI use, subprocess lifecycle, exit codes/logs, FLAC, error correction and optional AccurateRip; record gaps separately from device evidence.
- [x] Prepare manual validation steps and source-confirmed command examples; record exact executed arguments and profile snapshots separately from unexecuted plans.
- [x] Check the official portable package, binary version/signature, included dependencies/license documents, and recognition of the isolated named read-settings profile.
- [x] Manually run one track and a full **user-authorized** CD on DW316 to new local output directories; record successful process exit codes and logs.
- [x] Verify all 11 FLAC files by independent decoding and format/sample-count comparison with an independently read TOC; verify before/after TOC equality.
- [x] Compare track 1 with separate uncorrected reads: validated PCM MD5 and FLAC SHA-256 match. A later full +6-offset reread matches the original whole PCM after skipping its first 6 samples, but is 6 samples short overall; this is a failed length gate.
- [x] Record the user's Windows Media Player listening report and confirmation that generation required no special operation; later direct CLI probes also required no GUI actions.
- Carried risk: track-9 ending/timer/restart-dependent playback report. Local file checks found no length/hash/decode defect evidence; played-file identity/player cause remain unconfirmed, not marked passed.
- [x] Measure invalid inputs/output errors, internal timeout, external deadline, Ctrl+C, device release and safe retry. Detect truncated output by independent TOC length even when exit and FLAC decoding pass.
- [x] Measure authorized empty-tray preflight: CIM media absent, drive list exit 0, independent TOC exit 1/error in 0.044 s; no extraction, write or eject.
- [x] Perform user-authorized DVD read-only preflight after insertion report: CIM media present, list exit 0, independent TOC exit 1/no actual audio tracks in 0.038 s; no timeout, extraction, content listing/copy, playback, write or eject. User-reported medium and machine evidence are separate; do not infer exact DVD/data-CD physical type from the failure alone.
- Carried risk: actual data-CD and problematic-media error behavior is untested. Do not ask the user to hunt for media or mark these cases passed; document mocks/optional separately authorized real checks in Phase 2.
- [x] Retain the original 11 empty temp files; prove manifest-backed, path-checked quarantine of an empty temp on a disposable copy without changing audio. The specific cause of the leftover files remains unproven.
- [x] Verify independent AR/CTDB behavior: original audio matches all 11 AR v2 tracks at verification offset +6; 0/-6 do not. Native read offset +6 is demonstrably applied and matches AR v2 without a verifier offset.
- [x] Execute the bounded track-11 +6-offset PCM WAV diagnostic: exit 0 in 33.313 seconds, valid RIFF PCM but 9,987,174 samples (6 short), exactly matching independently decoded corrected FLAC. Original 22 audio files unchanged.
- New WAV/mixed-CUE direct DB verification was not performed. Retain that limitation; do not request network permission or repeat DB queries for the same independently matching PCM as a next step.
- [x] Receive the user's selection of A via Dot and record it in SPEC §6.1. Preserve uncorrected output with full count/length checks and verification offset +6; explicitly accept unproven disc edges. Native +6 short output stays failed. This does not select the engine or authorize Phase 2.
- [x] Measure a non-Ctrl+C stop approach without weakening retention: single-track process naturally finishes after a stop request; no next track starts. Forced termination of the owned process retains completed audio, observed output/temp/logs; TOC and original 23 audio files stay intact. Independent checks distinguish valid-but-short timeout output and canceled jobs with complete individual audio.
- Carried risk: forced-stop target was already complete, so arbitrary nonzero in-progress file preservation and crash/power-loss behavior remain unproved. Keep boundary stop as the normal method, avoid destructive Ctrl+C, preserve existing files/logs; test stop races and rejection of canceled jobs after approval. No retention waiver.
- [x] Inspect official CUETools Console Ripper 2.2.6 package, bundled licenses, actual Usage, boundary/metadata/eject/cancel code paths. Positive-offset tail padding and lack of a confirmed offline CLI path prevent a qualifying device comparison under current constraints; partial-output finalization is unproven.
- [x] Map measured evidence to SPEC and present the A/B quality tradeoffs plus one consolidated operator checklist. Existing alternatives do not currently prove both edge recovery and interruption preservation.
- [x] Confirm the user-restored original audio CD by targeted CIM and independent TOC; same 11-track TOC, exit 0, no extraction/eject/write.
- [x] Prepare the Phase 1 closeout recommendation, conditional adoption constraints, carried risks and concrete Phase 2 regression proposals. No fixtures or application code existed at that closeout point; the approved Phase 2 slice is recorded below.
- [x] Receive the user's explicit approval for Phase 1 closure, conditional freaccmd adoption and Phase 2 start; record the PR #2 squash merge above. Later phases and merge of implementation PRs still require separate authorization.

**Exit:** proved extraction to local temporary FLAC files with zero GUI operations during execution, **or** a documented decision to change engine/approach. Do not proceed by inventing CLI flags. Policy A does not legitimize the short corrected output or waive retention. The closeout recommendation asks the user to review the explicit residual risks before approving the next phase. Application scaffolding requires the user's approval of the validated result per AGENTS.md.

## Phase 2 — Approved closed and merged; external comparison deferred

**User decisions (2026-12-29, relayed by Dot):** at approximately 20:52 JST, accept option A for Phase 2 closure: local validation and offline checksum calculation, with fresh external DB comparison deferred. At approximately 21:25 JST, separately approve PR #3 merge and Phase 3 start. PR #3 was squash-merged at main `229d000c9e67d2edf700003c591b25358982ac9b`, independently confirmed. The local acceptance criteria in SPEC §7 are met. `check`, build and 157 Phase 2 tests passed on Node 24.14.1 / Windows. Retain the prior [one-rip measurement and its native-exit limit](PHASE2-INTEGRATION-RESULTS.md), [one offline calculation and historical 11/11 correspondence](PHASE2-OFFLINE-FLAC-RESULTS.md), and [final acceptance record](PHASE2-CLOSEOUT.md). The offline CLI native exit 2 was directly captured. Phase 2 finishing used synthetic fixtures only: no real-audio decode, optical action, DB query or data submission. AR/CTDB remain not-run, overall review-required and automatic publication prohibited. No Phase 4 or further merge approval follows.

- [x] Initialize Node 24 LTS + TypeScript strict + Vitest, pinned dev dependencies/lockfile, documented build/check/test commands.
- [x] Implement pinned device/TOC, direct process, independent FLAC and new local staging adapters; no shell argument interpolation. Updated real probe and full normal-path rip integration measured on the same authorized CD.
- [x] Implement manual `rip`, read-only `probe`/`devices`, existing-file `validate` and numeric-only `offline-ar`, with retained output/logs and explicit failed/stopped/review-required decisions. Clarify exit 2 and command-specific Ctrl+C in help/docs; fix validate's next-file stop boundary and test built CLI handlers with synthetic SIGINT injection.
- [x] Record the user's choice to defer external comparison outside local Phase 2 acceptance. Keep the [ARCUE restriction](PHASE2-EXTERNAL-VERIFICATION-BLOCKER.md), not-run/review-required and no automatic publication; do not pretend DB verification passed.
- [x] Implement offline AR v2 arithmetic with existing-PCM range proof, public-ID GET description and strict fake-response comparison. The 7a05fc3 prototype added 72 synthetic regressions; live HTTP remains absent and AR-only aggregate matched policy undecided.
- [x] After Dot's 7a05fc3 review, add offline-ar for completed Phase 2 job files only: full format/length/PCM MD5 validation and a numeric-only sink in the same decode, source/manifest/tool snapshots, final stop gate, JobStore evidence and uncertain-process lease retention. Add 22 synthetic regressions and perform the authorized +6 file calculation once. Historic v2 correspondence is recorded separately from fresh DB matching; actual CRCs/IDs/logs remain private.
- [x] Keep online adapters disabled and move their requirements to the explicit deferred backlog below. Existing synthetic matched-port tests are not fresh DB evidence.
- [x] Test mock device/TOC preflight, real independent synthetic FLAC decoding, process deadlines/cancel/races, preservation and built CLI entrypoints.
- [x] Run project-driven ripping integration once on the same authorized CD/new output with matching pre/post TOC, all 11 decode/format/length checks and PCM/file hash comparison. Record external not-run/review-required and the unrecorded native-exit limitation separately; no extra media or rerip.
- [x] Generate runtime-only synthetic silence FLAC fixtures: 44,100 and 44,094 stereo frames at 44.1 kHz/16-bit/2ch, both independently decodable. For expected 75 sectors ×588, the short fixture must fail length even with mocked exit 0/done/external match; never make it publishable.
- [x] Test boundary-stop/exit races, no next-track launch after stop, owned-PID deadlines and preservation of completed/existing partial files/logs. Mock no-media/non-audio/unknown TOC without starting the ripper. See the closeout test matrix.
- [x] Address PR #3 safety review: fresh single-DW316 CIM/TOC/engine binding, last synchronous spawn gate, bounded post-exit pipe draining/kill confirmation, retained recovery locks and a pinned runtime copy. Initial 20-file preflight correctly blocked unsupported FLAC; add only an identical official Ogg DLL alias (21 placements), test it and verify actual FLAC help before the one real rip. Preserve both failed and passed preflights. Real execution followed Dot's safety re-review.
- [x] Keep automatic ejection, watcher, metadata, SMB publish and service installation absent.
- [x] Carry unverified operating limits explicitly: physical Windows Ctrl+C isolation, arbitrary real freaccmd partial writes, actual data-CD/problem media, parent-crash/power-loss/descendant-process and cross-root-lock limits. They are not proved by software-only tests and are not silently waived.

**Local exit met:** manual CLI produces all valid staged FLAC files, independently checks content/length/diagnostics and preserves failures, then computes offline numbers from proven unchanged inputs. Exit 2/review-required is expected without fresh DB verification. Final scope/implementation review remains pending; do not proceed automatically to Phase 3 or merge.

## Deferred online verification backlog — outside local Phase 2 acceptance

- [ ] Confirm AccurateRip prior agreement for this client, HTTPS endpoint compatibility and a bounded transport with no redirect/fallback/unauthorized fields.
- [ ] Prove CTDB checksum-only response/verification with no parity/repair URL GET, Submit or sample padding/repair.
- [ ] Identify a safe AR-only/read-only/target-limited path in an approved existing app. PerfectTUNES is only a researched candidate; no compliant execution path, install/run/contact or approval is claimed.
- [ ] Decide whether AR alone can produce aggregate matched; preserve local gates and separate any future publication approval. All real DB access needs its own approval.

## Phase 3 — Identification and tagging

**Current scope:** after Dot reviewed01bf0d1, offline MusicBrainz30s HTTP default/cap in client/wrapper/native transport,120s overall/max2GET/1.1s gate/known cooldown preserved. Official terms/privacy and a minimal future separately authorized recovery path documented; finite tag preflight diagnosis is unconnected/fake only. [Review](PHASE3-MUSICBRAINZ-30S-REVIEW.md). check/build/25files586tests pass, ordinary CLI sealed, no real queries/private input/evidence access or retry. STOP for draft review; automatic metadata MVP remains incomplete.

**2026-12-30 update:** Dot reviewed 726860d and relayed the user's continuation request. Add only the explicit source/validation/request-hash to new private metadata-job binding, with injected fake requests and synthetic/invented fixtures. Normal CLI metadata remains sealed before reads/network, and native HTTPS is not wired to it. See [job contract and bounded guarantees](PHASE3-METADATA-JOB.md). No real audio/optical/query/tag actions. Same draft PR; review required before opening real I/O.

**Next reviewed slice (f0b46dd):** implement dedicated-root read-only Windows safety inspection, post-rate source checks, durable evidence before the next request, clock/lease safeguards, strict receipt replay and private SHA-pinned request preparation. Same CLI seal, fake-only lookup tests; only newly created empty roots receive native read-only inspection. See [concrete live-lookup prerequisites and root rejection](PHASE3-LIVE-LOOKUP-GATES.md). check/build/350 tests pass; the empty native test root fails strict DACL policy, so no real metadata root is approved or used.

**A approval/preparation update (2026-12-30 08:48 JST):** the user explicitly approved only a new private root's restricted ACL and one same-disc trial of at most two fixed MusicBrainz GETs. Dot reviewed 3ea8854 and requested preparation, with no GET yet. Created one unique LocalAppData root, restricted only its ACL, independently checked root/child-dir/empty-file privacy, then read-only hashed the authorized 11 tracks/manifests/TOC into private pinned preparation. Originals unchanged, no redecode. Scoped settings/SIGINT/GET-budget/once-marker CLI passes synthetic tests; private reviewer-release is absent and actual GET count remains zero. See [result and next reviewer action](PHASE3-AUTHORIZED-PREPARATION.md). Same draft, stop for short review. A authorization persists; no extra human approval is required within that unchanged scope after reviewer release.

**Latest one-shot result:** Dot reviewed bcac8f3; after a launch approval-review rejection, the user directly authorized the same bounded egress in this chat. Source tree/full runtime/private plan/ACL/same-disc pin checks passed; release was created and built CLI invoked once. First request pipeline hit its 5-second deadline, no confirmed HTTP response/candidate, unavailable/exit 1. One intent, actual wire count unknown with upper bound 1; no retry/detail request. Original snapshots unchanged; process closed, evidence/once/recovery lease retained. See [non-identifying result](PHASE3-FIRST-LOOKUP-RESULT.md). This does not complete metadata lookup or Phase 3; stop at draft review.

**Current offline verification:** npm run check and npm test (including build),25 files/586 tests pass on Node24.14.1/Windows. Previous572 plus14 slow-HTTP/shared-budget/finite tag-stage cases. Focused3 files76 pass. Fake transport/clock, generated silence FLAC and new test roots only; no real API/private inputs or old-state access. Actual tag/lookup success is NOT claimed; previous real preparation and preflight-failure records remain history.

- [x] Implement all-audio independent TOC to Disc ID using the official libdiscid algorithm; check an invented vector independently with .NET SHA-1. No libdiscid binary or actual disc-ID lookup is claimed.
- [x] Separate exact lookup (`cdstubs=no`, no TOC fallback) from non-executable approximation; handle multiple releases/media, missing/NULL data, track order/count, explicit titles/artist credits and disc positions without guessing.
- [x] Describe only fixed HTTPS GETs, meaningful User-Agent, shared 1.1-second gate, Retry-After, bounded deadline/size and strict JSON responses; test fake I/O failures/cancellation/uncertain closure. The initial slice had no concrete network adapter; the subsequent injected-only adapter is recorded below.
- [x] Test Japanese, Various Artists, multi-disc, unsafe Windows components and collisions with invented metadata. 85 added tests; check/build and all 242 tests pass locally, not a CI or live-service claim.
- [x] Add isolated Node HTTPS request adapter with send-boundary canonical checks, private non-reused/no-proxy agent, TLS verification, raw duplicate-header rejection, bounded body/deadline and separate request/response/socket close confirmation. 46 injected tests, no network; check/build and all 288 tests pass locally. No CLI/job integration or live connection proof.
- [x] Bind pinned Phase 2 source and offline independent-validation manifests/current hashes to a separate new private metadata job; keep original files read-only. Add sealed normal CLI plus fake-injected entrypoint tests, duplicate claims, shared-root cross-process MusicBrainz lease/persistent spacing, response evidence and failure/unknown-closure retention. 30 added tests, 318 total pass with check/build. No real transport invocation; Windows ACL/arbitrary reparse/clock-discontinuity/real privacy guarantees remain unproved.
- [x] Add a fixed-root policy with read-only native NTFS/owner/DACL/inheritance/reparse inspection and fail-closed identity initialization. Native empty-root inspection confirms rejection, not privacy success; no ACL/SID text or settings changes. Recheck after rate waiting; persist responses before next request; retain lease on clock/long cooldown/storage/unknown I/O; validate complete receipt hashes/JSON and replay resolution; prepare private pinned requests from fake fixtures. 32 added regressions/350 total, no live GET/source audio/Disc ID reads.
- [x] Receive A approval and provision a unique new LocalAppData root only; no parent/existing ACL changes. Native root/child-dir/empty-file owner/privacy checks pass. Read-only same-disc 11-track source/validation matching and unchanged-source pinned preparation pass; session/request files private.
- [x] Add scoped private-settings CLI and SIGINT bridge, reviewer-held release bound to session hash, durable once marker and maximum two canonical GET attempts. 16 additional regressions/366 total with check/build; fake networking only. Actual prepare CLI exit 2 measured, held entry verified with HTTP factory forbidden.
- [x] Review bcac8f3 and invoke the bounded built CLI once after direct user egress confirmation and all preflight gates. Measured a first-request deadline failure, not lookup success. No confirmed HTTP status; one intent/at most one actual GET, source unchanged, no retry, retained recovery lease/once/evidence.
- [x] Separate local preflight/rate/evidence from actual HTTP's maximum 5-second deadline under the existing 120-second overall bound. Record non-identifying stages and unknown wire transmission; test slow local work, independent network timeout/closure, guards, cancel/late persistence, receipt-v2 required observations and retained recovery. Fake/synthetic only; no historic/private-root reads, reset or live query. Design review is pending; the actual failure cause stays unconfirmed.
- [x] Propose and fake-test an explicit individually approved successor contract without deleting old lease/once/claim/evidence. Bind complete lineage, all stop/owned-I/O proofs, fixed root/source/request, new consent and finite cooldown. Reserve one successor before append-only approval/receipt so crash or competing consent cannot bypass the parent slot. Non-executable output only; actual recovery/history attestation and durable native journal remain unimplemented, normal CLI sealed.
- [x] Perform the separately authorized limited read-only existing-root preflight after 6047f3a. Parent exit/stdio evidence and retained once/recovery/lease are present; finite rate bound elapsed by current wall clock. Process creation/boot/owned-I/O/pending-write/descendant/clock proofs are absent, source/request/hash binding remains unchecked. Inventory: one job/intent/response/recovery, zero observation/completed receipts, zero unexpected job-record names. No resume, mutation or fresh query; propose reviewed post-reboot boot attestation as a candidate, not an action/approval.
- [x] Prepare injected-only Windows boot observation/comparison and native record journal on new test roots. Reject Fast Startup/same boot/unknown clock/checkpoint; preserve historical unknowns, honor finite rate/Retry-After plus current monotonic wait. Pin whole record inventory and source/request roles; root-global exclusive successor, new individual consent, file sync/readback, receipt identity/reread, partial/competition/ABA rejection. No actual boot/native launch/private-root work.
- [x] Verify five legacy source files identical at reviewed bcac8f3/d294870 refs, inspect the reviewed one-shot helper source, implement actual controller/ProcessResult/session/request/claim/lease/source schema import without invented IDs. Reuse bindInput and the record scanner, add initial boot observation and exclusive self-identity checkpoint reread. Enforce full old-boot time ordering/clock/log/type gates; draft one bounded checkpoint-only consent question, no real operation or consent request.
- [x] Read MusicBrainz official rate guidance and RFC 9110 Retry-After/503 sections only. Distinguish confirmed header, proved-unsent, no observed response and unknown acquisition; no standard-derived finite fallback for old lost evidence. Old recovery stays held, not an RFC-mandated permanent ban. Do not request reboot or execute the earlier checkpoint consent plan now.
- [x] Add a separate pinned, user-confirmed manual local-record path, compose display fields with confirmed TOC/source pins, and reuse copy-only verification. Manual provenance only, no inferred MBIDs, no inherited MusicBrainz tags in new copies. Synthetic fixture integration/readback/source preservation and sealed manual-tag CLI tested.
- [ ] Hold old restart/checkpoint execution until an explicit unknown-response/rate recovery policy and complete state-handoff path can be reviewed. Reboot alone supplies no missing HTTP header. Preserve prepared code/consent draft as history, not a current user action. Any later real GET still needs fresh direct trial consent and all native gates.
- [ ] Confirm an authorized real TOC's Disc ID and actual MusicBrainz schema through a separately reviewed minimal lookup path; bind private evidence to JobStore and prove live transport safety/cache/rate coordination first.
- [ ] Integrate metadata fetching and recoverable outages with retained local audio/job state. Pure/fake resolution cannot prove real persistence or restart recovery.
- [x] Implement fixture-injected copy-only FLAC tags with explicit exact release/medium adoption, Japanese/Various Artists/join phrases, explicit MBID role/track-disc totals, separate Windows basenames/collision checks, all-source before/after hash and full independent PCM/TOC verification, UTF-8 readback and failure/partial retention. Official FLAC 1.5.0 only; normal tag CLI sealed, no real source/tag I/O.
- [ ] Bind reviewed real metadata receipt/source validation to a separately authorized copy-only tag entrypoint and validate actual Windows privacy/runtime/interruption behavior. Synthetic tagging is not full Phase 3 completion.
- [ ] Retrieve art when allowed; test cover-art writes and full album/artist path planning separately. No artwork or publication in this slice.
- [ ] Preserve successful audio when online services fail, with review-required state.
- [ ] Validate complete output-path containment/collisions/long paths before using metadata as paths. Component checks do not authorize file writes.

**Exit:** known CD gets correct tags and folder structure; unknown CD remains intact and reviewable.

The first slice does not meet that full exit: no live metadata, path creation or tag writes. Metadata `resolved` never changes fresh AR/CTDB not-run, overall review-required or publication prohibition. Phase 4, eject/watch/services, persistent settings, Full access, main writes and further merges are not authorized.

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

- 2026-12-30: Dot reviewed01bf0d1 and prioritized automatic metadata MVP. Offline change raises HTTP client/wrapper/native cap/default from5s to30s, keeps120s whole/max2GET/1.1s/rate/knownRetryAfter/no retry/closed-unknown preservation. Two29s fake requests plus local hooks resolve in88.1s; excess local cost fails at120s. Public primary API/rate/license/privacy/CAA documents checked; future new trial conditions and historical unknown risk documented without reopening old state. Unconnected finite tag diagnostic proposal tested with fake checks/new roots; no actual cause claimed. check/build/586 tests pass (14added); same draft STOP, realAPI/oldroot/source/record/plan/evidence/controller/launcher untouched.

- 2026-12-30: Dot approved the prepared79d2e2d fixed manual trial under direct user permission. One scoped controller run passed reviewed code/plan/compiled40/source11 binding but stopped at root-runtime-privacy before reviewer release/launcher. Original snapshots unchanged, release/once/tagging/controller-start all absent, no audio copy/tag/decode or HTTP. Compound stage does not identify the individual root/runtime/privacy/space failure; do not speculate or treat prep success as current success. No retry. Retain private failure record, publish non-identifying result/docs only, same draft STOP. [Trial result](PHASE3-MANUAL-TRIAL-RESULT.md).

- 2026-12-30: User directly authorized read-only inspection of the same 11 FLAC/validation records, one new tag-only folder ACL, and one later copy-tag trial; prepare first and wait for Dot. Scoped preparation succeeds after fixing an unavailable Get-FileHash helper by using standard .NET SHA256 on the same archive/file inputs. Independent source/request/validation/TOC/current hashes and official runtime match; original snapshots unchanged. New root/child/file privacy and free-space checks pass, private record/plan/approval/runtime/held launcher are pinned; all 40 compiled JS match reviewed source file set, launcher syntax/pin re-read passes. No real decode/copy/tag/GET/once consumption; no reviewer release. Docs-only result update, previous 572 tests are historical (not rerun), same draft STOP for review. [Preparation proof summary](PHASE3-MANUAL-PREPARATION-STATUS.md).

- 2026-12-30: Dot reviewed 8863d78/572 and relayed the scoped user permission for one same-source manual copy-tag trial and new-folder-only ACL. Prepared a local preparation script only (syntax check passes). Automatic approval review rejected its scoped launch before process creation because direct trusted user permission for private reads/new-root ACL was not confirmed. No source binding/runtime/ACL/space measurement, new root/private record/launcher or audio copy/tag/once consumption occurred. No retry/bypass. Asked one direct scoped preparation question; waiting. [Non-identifying status](PHASE3-MANUAL-PREPARATION-STATUS.md). Same draft, stop.

- 2026-12-30: Dot reviewed 971410a/559 tests. Added source-only manual-trial preparation: external fixed Phase2 request pin/independent source binding, display-only composition, confirmed record/runtime/private-root/scoped operation pin, retained exclusive once and privacy guards. Normal CLI stays sealed. check/build and 572 synthetic tests pass (13 added), including one winner under contention and partial retention. A first sandbox run had 8 existing junction/PowerShell/fixture-timeout failures; scoped synthetic-test rerun passes all 572 without weakening checks. Real private root/source/metadata/HTTP/tagging untouched. Documented one human display-input/consent and later fixed-launcher prerequisites; same draft, stop for review. No real trial authorized by this preparation.

- 2026-12-30: after bcac8f3 review, automatic approval rejected the launch before process creation; no markers or GET then. User directly reconfirmed same Disc ID/unique release MBID-only maximum-two GET permission in this chat. Subsequent preflight passed and one built trial ran. First request processing deadline, unavailable/exit 1, no HTTP status/candidate, actual wire count unknown (upper bound 1). Retain source immutability, evidence/once/recovery lease, stop without retry. Result-only docs update; implementation/build and earlier 366 tests unchanged.

- 2026-12-30 08:48 JST: user chose A, relayed by Dot: restrict ACL on a new log-only root and allow at most two minimal same-disc MusicBrainz GETs. After 3ea8854 review, prepare only and stop before lookup. New root/child/empty-file ACL checks pass; original 11-track source hashes/manifests/TOC match retained independent validation. Actual private request/session preparation succeeds, HTTP=0, no redecode. Scoped CLI is reviewer-held, 366 tests pass, same draft PR awaits short review before the already-approved trial.

- 2026-12-30: Dot reviewed f0b46dd and requested concrete live-query prerequisites without enabling live I/O. Added read-only dedicated-root gate, monotonic lease timing, per-response durable sink, receipt replay and private request preparation; check/build/350 tests pass. A newly created empty native test root has Fixed NTFS/current owner/full inheritance/plain ancestors but strict DACL=false, so it is rejected and no ACL is changed. Actual root approval and real input/GET authorization remain pending; same draft PR, stop for review.

- 2026-12-30: Dot reviewed 726860d and relayed the user's request to continue. Bound metadata entrypoint/private evidence using fake-only transport; normal CLI disabled before input access. Local check/build/318 tests pass including synthetic Phase 2→metadata integration and a separate Node lease contender. No real input/query/tag/drive work. Same draft PR, stop for review of entrypoint/minimal outgoing data/preservation before any live slice.

- 2026-12-29: Dot reviewed PR #4 6b72ff4 and authorized only the minimal HTTPS transport plus synthetic/injected tests. Added fixed send options, private no-proxy/non-reused Agent, raw-header/bounded-response and close confirmation. check/build/288 tests pass with no native request calls. CLI/job binding and real queries remain outside this slice; same draft PR, review pending.

- 2026-12-29, approximately 21:25 JST: Dot relayed the user's explicit PR #3 merge/Phase 3 approval. Independently confirmed squash main `229d000c9e67d2edf700003c591b25358982ac9b`; begin a new Phase 3 branch while preserving Phase 2 work. First slice is pure Disc ID/strict candidate resolution with fake ports only, 85 new tests/242 total. No real metadata/audio/art/tag access or Phase 4 work; draft review pending. Historical earlier entries describe their then-current authorization.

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

- 2026-12-29: Original authorized CD restored after DVD; exact independent TOC matches, 0.053 s/exit 0, no ripping. Recommend a bounded Phase 1 closeout and conditional freaccmd selection under policy A, retaining all unverified limits. Prepared synthetic non-music valid-short FLAC regression plan only; await explicit user approval before Phase 2 implementation or merge.

- 2026-12-29: User approved the reviewed PR #2 merge, Phase 1 closure and conditional freaccmd adoption, and authorized Phase 2 only. New branch `feat/phase2-manual-cli` starts from squash main `6566669eb42b19d0190d3c6b0ef64a1361c33763`. First slice adds a safe manual CLI and 29 passing tests at a42ad9e; no new ripping/metadata/publication or unauthorized merge performed.


- 2026-12-29: PR #3 review safety fixes: single supported optical device and fresh CIM/TOC/engine binding before each spawn; late boundary-stop gates; separate process/kill/drain limits with uncertain-process lock retention; 20-file archive-derived runtime allowlist and source/copy integrity checks. check/build and 60 software tests pass. No post-review hardware calls, rip or online verification performed; safety re-review comes first.

- 2026-12-29, approximately 20:52 JST: Dot relayed the user's explicit selection of Phase 2 option A: defer fresh external DB verification and close at local checks/offline checksum calculation. Local acceptance is met with the retained 11-track measurements, historical 11/11 v2 correspondence and synthetic regressions. Finish by aligning SPEC/PLAN/README/help, fixing validate's file-boundary stop and passing 157 tests; keep draft review pending, review-required, no publication, no merge or Phase 3.

