# Product and technical specification

Status: **Phase 2 approved closed/merged; first Phase 3 Disc ID/metadata slice in draft review** (2026-12-29). The user selected local closeout with external DB verification deferred, then separately approved PR #3 merge and Phase 3 start at approximately 21:25 JST via Dot. Squash main is `229d000c9e67d2edf700003c591b25358982ac9b`. This slice uses invented metadata and fake ports only. Fresh AR/CTDB remains not-run/review-required; publication and Phase 4 remain unapproved.

## 1. Problem and user experience

A user wants to archive owned audio CDs with minimal attention. Insert a disc into a Dell DW316 connected to **Olivia** (Windows). A background process identifies the disc, extracts all tracks to lossless FLAC, applies correct tags and album art where available, stores the album in `/srv/music` on **Olivia-server** (Ubuntu VM) via an authenticated SMB share, and ultimately makes it available in Navidrome / Ampsonic. On success, the drive ejects. Normally no GUI interaction is needed; on ambiguity or failure, the process retains work and informs the user.

### In scope
- Audio CD-DA (not DVD/Blu-ray ripping).
- Windows-native process orchestration using TypeScript/Node.js and selective PowerShell.
- MusicBrainz metadata, Cover Art Archive when available, configurable filename conventions.
- Safety checks for integrity, duplicate detection, restart/retry, failed/ambiguous jobs, structured logs.
- Manual CLI operation first; automated insertion detection and unattended startup later.

### Out of scope (initially)
- Video disc ripping, DRM/copy-protection circumvention, a custom audio extraction codec, GUI management UI, transcoding to lossy formats, changing existing Navidrome/Docker setup, remote public network exposure.

## 2. Environment and established facts

- Windows PC: Olivia. Optical drive: Dell DW316, USB.
- Hyper-V Ubuntu VM: Olivia-server. Music library on Linux: `/srv/music`.
- Existing service: Navidrome; player: Ampsonic.
- Verified by user: PowerShell detects drive/media via `Get-CimInstance Win32_CDROMDrive`; `Shell.Application` `Eject` action works with correct drive letter.
- Exact SMB UNC share, credentials, drive letter stability, filesystem semantics, Navidrome scan interval, Windows login/session requirements, task execution account: **to verify**. Do not hardcode an address, account name, or password.
- Platform decision: **Windows native**, not WSL or Hyper-V USB passthrough.

## 3. Primary workflow

1. Detect disc insertion and debounce transient drive state; ensure only one job per drive at a time.
2. Read disc table of contents / MusicBrainz Disc ID by a **verified** tool or library. Note: a generic OS drive record alone does not uniquely identify an album.
3. Query MusicBrainz with an identifiable User-Agent and rate-limit/caching. Handle zero, one, or multiple releases without guessing. Fetch cover art when available.
4. Rip **every audio track** via validated Windows CLI ripper, retaining raw logs, checksums and any available accuracy reports.
5. Verify number of tracks, readable and decodable FLAC, expected lengths/sizes, engine failures, and any AccurateRip comparison when supported. Distinguish 'verified' vs 'ripped without external verification'.
6. Apply Vorbis comments / FLAC tags (album, album artist, track artist, title, track/disc numbers, date, release identifiers as available). Add cover art without corrupting audio. Mark missing tags as incomplete rather than fabricated.
7. Normalize output paths safely (Windows reserved characters, collisions, Unicode, long paths). Proposed pattern: `Album Artist/Album (Year)/NN - Title.flac`; final naming is configurable.
8. Check destination for existing albums/tracks and persisted prior jobs; **never overwrite** without explicit user action. Hashes and disc identifiers help avoid duplicates, but different editions/masterings may share metadata.
9. Write locally to a staging area. Transfer to a temporary destination directory **outside the scanned library when feasible**, validate counts / hashes, and publish with a final rename within destination filesystem. Do not claim cross-filesystem rename or remote copy is atomic.
10. Wait for or trigger Navidrome rescan **only if supported and safely configured**; otherwise rely on verified configured scan interval. Do not promise immediate availability before scan completes.
11. Eject drive; record success, log location and a short notification. Never interpret successful ejection as proof of successful rip.

## 4. Failure policy and decisions

| Situation | Policy |
|---|---|
| No metadata or multiple MusicBrainz releases | Keep ripped audio in a quarantine/review queue. Do not assign arbitrary tags; notify. |
| Missing cover art | Continue with valid metadata; log warning. |
| Bad/scratched disc or mismatched track count | Mark rip failed/incomplete, preserve logs and partial files for diagnosis; never publish automatically. |
| AccurateRip unavailable / not found | Record `unverified`, not `verified`; decide publication policy explicitly. |
| Destination already exists | Skip auto-publish and request review; never overwrite. |
| SMB disconnected / permission denied / disk full | Keep the original local job and retry with exponential backoff; no permanent data loss or infinite tight loop. |
| Windows restart / crash | Resume from persistent job state, avoid concurrent duplicate jobs, revalidate stages. |
| Drive empty / accidental insert during active job | Ignore unsupported events; avoid two concurrent rips. |
| Eject fails | Log/notify separately; successful library publish need not be rolled back. |
| Disc ID / metadata API outage | Cache and retry; do not treat inability to tag as inability to preserve audio. |

**Eject policy (to finalize with user):** Eject on successful publication. On failure, consider eject with a distinctly visible or logged notification only after captured data is durable; if the user might reinsert to retry, retaining the disc may be safer. Make this configurable, never silently claim full success.

## 5. Design boundaries / architecture

```text
Dell DW316 (USB) -> Windows adapter (PowerShell / device polling)
                  -> orchestration state machine + persistent journal
                      -> ripping adapter (conditionally selected freaccmd 1.1.7)
                      -> metadata adapter (MusicBrainz / Cover Art Archive)
                      -> tagging adapter (FLAC tagging tool; TBD)
                      -> staging / verification / duplicate checks
                      -> SMB publishing adapter -> /srv/music -> Navidrome scan
                  -> eject adapter / structured logs / optional notifications
```

Suggested modules (implementation may refine):
`src/drive/`, `src/ripping/`, `src/metadata/`, `src/tagging/`, `src/storage/`, `src/orchestration/`, `src/notifications/`, `src/main.ts`; `scripts/` for PowerShell; `tests/` for Vitest. These folders need not be created until the first code implementation.

State examples: `IDLE` → `DETECTED` → `IDENTIFYING` → `RIPPING` → `VERIFYING` → `TAGGING` → `STAGING` → `PUBLISHING` → `COMPLETED` → `EJECTING` → `IDLE`. Alternative terminal/recoverable states `REVIEW_REQUIRED`, `RETRY_PENDING`, `FAILED`. The metadata lookup may occur before or after ripping if needed; do not block audio preservation on tagging network availability.

### Tech stack (chosen vs provisional)
- **Chosen:** TypeScript, Node.js LTS, strict TS config, Vitest, Windows PowerShell via external process, Windows Task Scheduler when ready.
- **Provisional:** online verification adapter (not implemented in the first Phase 2 slice), FLAC metadata tool (e.g. `metaflac` CLI or a well-maintained alternative), CD TOC/Disc ID tool, persistence store (SQLite or append-only journal), Pino logging, notifications (Slack optional).
- Prefer Node `fs`, `child_process`, `fetch` where suitable. Use external processes through secure argument handling, no shell interpolation.

## 6. Nonfunctional requirements

- **Safety:** original disc untouched; never modify existing library albums automatically.
- **Correctness:** successful job means all intended tracks processed, valid FLAC files, transfer verified and published; accurate rip verification reported separately.
- **Reliability:** idempotent jobs, resumable after interruption, bounded retries, durable local staging.
- **Observability:** job ID, time, drive, disc fingerprint, phase, result, errors, engine output path, sanitized logs; no password or token logging.
- **Unattended:** later install as a background task using an account with explicit permission to access USB device, local staging, network share; test with locked session / reboot.
- **Security:** least privilege; secrets via secured OS facilities/config not Git; no untrusted metadata passed into executable command strings; path traversal defense.
- **Maintainability:** adapters behind interfaces, testable without drive/network; docs capture real device test results.

### 6.1 Rip quality policy selected by the user (2026-12-29)

The user selected **A: preserve uncorrected engine output and qualify external verification with its offset**. That quality-policy choice alone was not implementation approval. The user subsequently approved Phase 1 closure, conditional freaccmd adoption and Phase 2 on 2026-12-29; see PLAN. No later-phase or publication approval follows.

- Preserve the original extraction without sample shifting, padding, synthesis or repair. Require all intended tracks, independently decodable FLAC, the expected format and every track's independent TOC sample count. Truncated/short/missing/error output remains failed or incomplete and must not be published.
- Record storage read offset and verification offset separately. Current evidence for the authorized DW316/test disc is uncorrected storage and external verification at +6 samples (about 0.136 ms). Do not generalize that value to other drives/firmware/discs without evidence.
- An AR/CTDB match is reported with the verification offset and with **disc-edge recovery unproven**. The user accepts this boundary limitation for policy A; the system must not claim reference-aligned, sample-complete edge recovery. A native +6 output that is 6 samples short still fails the length gate and is not an alternative successful artifact.
- Preserve completed audio, existing partial files and logs on failure/stop. The retention requirement is unchanged; an engine cancellation path that deletes in-progress audio is not automatically acceptable because A was selected.
- External comparison unavailable/not found/nonmatching remains explicitly unverified/review-required with artifacts retained. Do not automatically publish errors, incomplete output or review-required jobs. Publication policy and later implementation remain separate approvals.

## 7. Acceptance criteria

On 2026-12-29 at approximately 20:52 JST, the user explicitly selected Phase 2 option A via Slack, relayed by Dot: defer external DB verification and close Phase 2 at local validation and checksum calculation. This preserves §6.1, retention and the prohibition on automatic publication. See the [acceptance record](PHASE2-CLOSEOUT.md).

Required for this local MVP: one authorized physically tested disc yields every staged FLAC with independent full decode/format/PCM MD5/TOC-length and diagnostic checks; existing inputs remain unchanged; failures/stops preserve artifacts; a completed job can supply PCM directly to offline AR v2 numbers only after the independent gates and before/after source checks pass; strict checks/build/synthetic regressions pass; logs/exit states are explicit. These local criteria are met by the retained measurements and tests. No fresh DB match is required to close this phase.

Exit 2/review-required is an expected locally complete result when fresh comparison is not-run. It is never a failed local check reclassified as success, nor overall validated/published. Historical 11/11 v2 agreement is reproducibility evidence only. Current CLI has no publication functionality. Completion of Phase 2 alone did not authorize a merge or Phase 3; those were separately approved at approximately 21:25 JST as recorded above.

Deferred online backlog: AR prior agreement/HTTPS/live-transport safety, CTDB checksum-only lookup without repair/parity/Submit, and a proven safe path in an approved existing application. AR-only aggregate matched policy and automatic-publication thresholds remain undecided. Next product phases require separate approval; their acceptance is outside this local closeout.

### 7.1 First Phase 3 slice acceptance and limits

Use the independent all-audio TOC for the official MusicBrainz Disc ID calculation. Exact lookup disables CD stubs and never silently falls back to approximate TOC results. Metadata can resolve only one fully validated release/medium with matching offsets/count/order and explicit titles, artist credits and disc positions. Unknown, missing, NULL, unsafe or ambiguous values require review, without invented fallback values. Preserve Japanese display credits/joinphrases and Various Artists/multi-disc information.

The first slice provides pure calculation, fixed bounded HTTPS GET descriptions, fake-only candidate tests and conservative Windows component checks. Following review of PR #4 6b72ff4, the next authorized slice adds a minimal Node HTTPS transport, tested only through an injected native-request port. It is not connected to CLI/jobs, and no actual query, audio read, cover fetch, path creation or tag write is performed. check/build and 288 tests pass, including the existing 157 Phase 2 regressions. See [initial rationale](PHASE3-METADATA-SLICE.md) and [transport contract and unverified limits](PHASE3-HTTPS-TRANSPORT.md). This is software review evidence only, not proof of a live TLS/API connection.

Full Phase 3 still requires a reviewed/authorized minimal real lookup, private job evidence and outage handling, safe complete path planning, and separately tested tag/artwork writes without changing PCM. Metadata resolution is independent of rip verification: it cannot override quality policy A, a failed local gate, fresh AR/CTDB not-run, review-required or the publication prohibition. This slice ends at a draft PR; no merge or later phase is authorized.

### 7.2 Metadata job binding slice (2026-12-30)

Following review of 726860d, the new metadata entrypoint accepts an explicit request-file SHA-256 binding source/independent-validation manifest hashes and TOC. It rechecks current file identity/hash/length against the prior complete independent validation and checks for changes before requests and after response/evidence work. It inherits that local validation; it does not decode audio afresh or authenticate an adversarially forged manifest. Originals are read-only and evidence goes to a separate new job.

All service ports remain fake in this slice. Normal CLI metadata returns disabled/exit 1 before input reads/network; no flag/env enables native HTTPS. Shared-root cooperative processes use one persistent MusicBrainz lease, request cooldowns and duplicate claims. Unknown closure/crash never automatically expires a lease. Provisional candidate/result cannot stand alone: completed receipt is needed and failure/recovery markers override it. A resolved candidate still means overall review-required/exit 2, never a rip-quality pass or publication permission.

check/build and 318 tests pass locally (30 additional), including new synthetic non-music Phase 2 validation and injected metadata evidence. [Contract and limitations](PHASE3-METADATA-JOB.md) distinguish shared-root/normal-clock assumptions and path/link checks from unproved Windows ACL, arbitrary reparse/race, clock-discontinuity and real-I/O guarantees. These must be reviewed before any actual query/tag test. No Phase 4 or merge approval follows.

### 7.3 Live-lookup safety preparation (review only)

Following f0b46dd review, require a reviewer-configured unique dedicated root and read-only Windows local-NTFS/current-owner/strict DACL/inheritance/plain-ancestor checks before private evidence. Unknown or broad/unsupported ACLs fail closed; nonempty uninitialized roots cannot be adopted. Native inspection of a newly created empty test root returned strict DACL=false and was rejected without changing ACLs. This does not approve a real evidence root.

Recheck inputs after rate waiting and immediately before transport; store each finite response durably before requesting detail; withhold/reject receipt on evidence failure. Verify complete receipt files/hashes/strict JSON and replay candidate resolution, not mere marker existence. Normal lease release waits a monotonic gap, clock discontinuity and long cooldown retain the lease, and no recovery auto-expires it. Cooperating processes still require the same root; arbitrary OS I/O stalls, hostile path/ACL races, power-loss guarantees and IP-wide coordination are outside this claim.

Provide private request preparation from pinned manifests as a tested entrypoint, but keep normal metadata-prepare and metadata CLI disabled before input/network access. check/build and 350 tests pass (32 new); actual lookups, existing real-input reads and tag tests remain unperformed. [Next decision and operating contract](PHASE3-LIVE-LOOKUP-GATES.md) lists actual root/ACL approval, reviewed CLI/SIGINT wiring and explicit minimal real-input/GET permission. Policy A/not-run/review-required/no publication remain unchanged.

### 7.4 A-authorized private preparation and reviewer-held trial

On 2026-12-30 08:48 JST, the user explicitly approved ACL restriction on a new local log-only root and a single same-disc MusicBrainz trial of at most two fixed GETs, without audio/hash/CRC/path/log transmission. Dot reviewed 3ea8854 and required this update to stop before GETs. Only the newly created LocalAppData root's ACL was changed; root/child-directory/empty-file and actual session/request privacy checks passed. Source/validation manifests and current 11-track hashes/TOC match the retained independent checks; actual preparation succeeds with originals unchanged and no redecode.

Generic metadata commands remain sealed. Scoped authorized-prepare/run require pinned private settings in the one configured root, current owner/file ACL checks and exact scope/source binding. Run additionally needs a private reviewer release bound to session hash and creates a durable once marker before transport. No retry or third GET is allowed. SIGINT bridges to AbortSignal; deadline remains a failure and uncertain activity retains recovery state. This is a local workflow gate, not a signature/authentication system against the owner/administrator.

check/build/366 tests pass, 16 additional. Actual GET count is zero, release and run-once markers absent. [Preparation result and operating contract](PHASE3-AUTHORIZED-PREPARATION.md) define the next short reviewer check and already-approved trial. No further human approval is needed unless scope/conditions change; no live GET in this update. Quality A/fresh AR/CTDB not-run/review-required/no publication and all later-phase restrictions remain unchanged.

### 7.5 First authorized trial result (not acceptance)

After bcac8f3 review and direct user confirmation in this chat, one built trial was invoked with all source/runtime/private-root/input gates satisfied. The first request pipeline hit its 5-second deadline. No HTTP status or release candidate was obtained, resolution is unavailable and native exit is 1. One intent exists; actual wire transmission is unconfirmed, with an upper bound of one GET. The 5-second budget includes local validation/rate/evidence as well as network work, so this does not establish an API/network-only cause.

Original source/manifest/settings snapshots remain unchanged and the process is confirmed closed. Private evidence, consumed release/once state and conservative MusicBrainz recovery lease remain. No usable complete receipt, retry, unlock, timeout adjustment or additional query in this task. [Detailed non-identifying record](PHASE3-FIRST-LOOKUP-RESULT.md). Phase 3 remains incomplete; historical synthetic 366-test success is not a live-service pass. Quality/publication restrictions stay unchanged.

### 7.6 Offline deadline separation (draft review)

After d294870 review, separate local preflight/hash/ACL/rate/intent and response persistence from the actual transport deadline. Retain the 120-second overall session deadline; start HTTP's maximum 5 seconds at transport invocation through bounded body/owned-I/O closure, with at most 250 ms closure grace on interruption. Native HTTPS retains its independent 5-second/250-ms safeguards. Local work is still cancellable/overall-bounded; uncertain workers or storage retain recovery. No later request may proceed before response and observation evidence are durably saved.

Record preflight, transport invocation, response, confirmed/unknown closure and persistence as non-identifying stage observations. Intent is not wire transmission proof; started transport has wireState=unknown even after a response. New response/receipt format 2 requires complete stage evidence plus existing raw-response/source checks and candidate replay. Old receipt versions cannot be accepted by this reader; nothing is migrated or changed in the actual historical evidence.

Normal metadata CLI, including authorized-prepare/run, is sealed before private input reads; injected fake ports exercise the workflow only. This update does not read/write the actual private root, historical evidence, original audio or real metadata, release/once/claim/lease state, nor issue HTTP. Historical failure/root cause and consumed recovery state remain unchanged. [Regression evidence and unverified limits](PHASE3-DEADLINE-SEPARATION.md). Quality A, fresh AR/CTDB not-run, review-required and no publication stay independent.

### 7.7 Explicit recovery contract (offline proposal only)

Retain old failure/approval/once/claim/lease/journal hashes and historical wire unknown/upper bounds. A different trial must have fresh individual user consent plus reviewer confirmation bound to the complete ordered history, fixed root/source/request and stopped-process-instance/owned-I/O/pending-write proofs. A known finite Retry-After/rate bound must have elapsed, followed by at least 1.1 seconds on a continuous monotonic/wall clock. Missing, ambiguous, running or changed state fails closed; PID alone or elapsed time is never stop proof.

An injected-only journal protocol exclusively reserves the parent's one successor first, then appends the new individual approval and final receipt, rechecking context between awaits. No delete/replace/reset operation exists. Crash/partial/late writes leave occupied slots and cannot authorize execution; competing approvals cannot obtain two successors. All records explicitly have executable=false. This is neither an execution token nor a way to bypass the existing MusicBrainz lease. Native attestation/journaling, recovery reconciliation and runner integration need separate review/implementation and new real-trial authorization. Normal CLI remains sealed and the actual consumed trial is untouched. [Design and concrete blockers](PHASE3-RECOVERY-CONTRACT.md).

### 7.8 Independent copy-only tagging slice (synthetic fixtures only)

Replay exact TOC/lookup/release resolution and require explicit adoption of the one release ID and medium number. Map the adopted album/title/display artist credits, album artist, track/disc numbers and totals and distinct release/recording/release-track/artist MBIDs to UTF-8 Vorbis comments. Preserve names/join phrases without fallback or filename rewriting. Separate explicit flat Windows basenames and case/NFC collision/path-length checks; full library hierarchy remains deferred.

Require pinned source files and existing official tools/runtime, full independent original decode/PCM MD5/44.1kHz-16bit-stereo/TOC length, fresh separate staging and exclusive copy with partial preservation. Only the new copy is passed to metaflac's writing operations. Read back bounded strict UTF-8 fields and compare the complete multiset, independently decode the tagged copy and match its PCM to the original, recheck all original/output snapshots and exact output inventory at the final gate. Existing/partial output jobs are never adopted, overwritten or removed. Errors/unknown owned processes/cancel retain outputs/logs and override any provisional result.

Only fixture-injected ports are available; normal tag command returns disabled before reads. This does not accept real metadata receipts, open old evidence or query services. Fixture root privacy is a fake proof; no real-root/ACL or real-audio tagging validation is claimed. Quality A, fresh AR/CTDB not-run, review-required/no publication and recovery blockers remain unchanged. [Tagging fixture evidence and limits](PHASE3-TAGGING-FIXTURE.md).

### 7.9 Limited read-only recovery preflight result (not a grant)

After 6047f3a review, the authorized same-root inspection projects only selected controller/preflight/end-record scalars, reads finite rate time and lease stat time, and counts record names. It does not read source files or metadata-payload files, interpret individual hash values, compare input pins, query current processes/boot, or write/remove any private record. Parent exit/stdio closure is recorded; complete process-instance/owned-I/O/descendant/pending-write/boot/clock-continuity proof is absent. A rate bound elapsed by current wall time does not prove continuity or complete Retry-After/history binding. Recovery remains blocked, old wire unknown/upper bound 1 retained, no complete receipt or new trial authorization.

Candidate next step is a user-controlled normal reboot plus separately scoped read-only boot/old-trial-time comparison and incomplete-record/pin reconciliation. This proposal neither reboots nor grants a new trial. Native successor-generation/lease/once and durable journal/stop-proof implementation still need review. [Non-identifying measured record and remaining gates](PHASE3-RECOVERY-PREFLIGHT-RESULT.md). Normal CLI/quality/publication restrictions stay unchanged.

### 7.10 Restart preparation (fake boot/new test roots only)

Use an independently reviewed pre-shutdown checkpoint binding the old boot event identity/times, controller/end times and complete inventory pin. A later full-boot observation must corroborate the old boot record, have newer event IDs/times, match CIM/uptime and retain complete clock evidence. Fast Startup/resume/same boot, unknown/changed clock, absent checkpoint/log/record consistency are rejected. The boot probe is injected-only and has never queried the real system in this slice. Prior-boot termination does not establish past-write durability.

Keep historical wire/HTTP/clock unknowns unchanged. Respect known finite rate/Retry-After bounds and require at least 60 seconds of stable current-boot monotonic wait; an unbounded/unknown Retry-After cannot be guessed away. A native record-only scanner verifies complete names/bytes/hash/file+directory identity and explicit source/request roles against a reviewed manifest. It cannot authenticate that manifest, substitute original-audio validation, or migrate the old legacy schema silently.

One fixed root-global preparatory gate precedes new consent and receipt, all exclusive append/file sync/readback. Old lease/once/claim/evidence stay untouched. New trial/approval IDs, scope, expiry and review pin are required; receipt reread needs a separately retained identity/pin and verifies gate/approval identities. Partial/duplicate/competition/observed replacement/clock change fail closed, with no cleanup. All receipts executable=false; normal CLI and legacy MusicBrainzLease are unchanged. Shared-root cooperating runners still require reviewed guard/launch/once integration, Windows privacy/boot validation and fresh direct user consent. [Preparation and remaining steps](PHASE3-RESTART-PREPARATION.md).

### 7.11 Exact legacy import and first checkpoint (synthetic only)

The reviewed bcac8f3 failed-once layout has no trialId/createdAt fields in its controller; ended evidence is raw ProcessResult. Import that exact schema and its file-stat times, not the earlier normalized journal fixture schema. Bind root identity, externally pinned session/prepared request, context hash, preflight/source snapshots, prepared receipt/invocation, actual job/claim formula, lease PID and rate. Reuse read-only bindInput/current-file hashes; no audio decode or new music is involved. Unknown/mixed/partial schemas fail closed. Historical wire/HTTP/clock and unknown Retry-After stay unknown, not reconstructed from the timeout.

Provide an injected initial boot probe with prior-record fields zero, then capture one exclusive boot-checkpoint-v1.json only after two stable validated full-boot observations and unchanged legacy/source binding. Require old boot start<=controller stat time<=end stat time<=old observation; old/new Fast Startup, unknown clock/log/order are rejected. Checkpoint is executable=false with payload hash/self file identity, file sync and reread against the same legacy inventory/source pins. Reopen refuses changed identity/payload or partial state. It does not modify the recovery journal, old records or trial authorization. Runtime/source/ACL/boot validity still needs separately authorized real checks, and no public output may include private fields.

[Schema map, fixture verification and draft one-time checkpoint-only approval](PHASE3-INITIAL-CHECKPOINT-PREPARATION.md). Normal CLI and all later-phase restrictions remain unchanged. Checkpoint approval is not real-query approval.

### 7.12 Manual metadata fallback (offline fixture integration)

Keep manual local metadata independent of the old MusicBrainz trial. The user supplies explicit album/album-artist/disc fields and ordered track title/artist strings, then confirms one pinned local JSON record combining those with independently established TOC/source pins and explicit safe basenames. Missing/ambiguous fields are not inferred. Manual records cannot carry MBID/lookup/release claims; all accepted fields are closed-schema and tagged display strings stay literal, including Japanese/VA/join phrases.

Persist provenance=manual-review, userConfirmed and local record pin, MusicBrainz=not-run, never exact-match. Reuse existing original hash/full PCM decode/MD5/format/TOC length, exclusive copy/tag/readback/final-source gates. A review-only manual-trial wrapper must independently bind the externally fixed Phase2 request pin through bindInput, validation/TOC/current source hashes; record self-declarations cannot select sources. Bind confirmed record/runtime/fixed private staging to an individually approved plan pin and retained exclusive once record. Recheck both the confirmed record and bound input at native/final boundaries, fail with preserved artifacts if either changes. Strip old comments on the new copy and write only manual fields, avoiding inherited or invented MBIDs. AR/CTDB remain not-run and overall review-required/publication false. Normal manual-tag/tag/metadata CLI is disabled before reads; only synthetic fixture ports can run this slice.

Official rate/RFC statements do not convert unknown response/header history into a known finite wait. Current recovery/approval path stays held, not a protocol-defined eternal lock; do not reboot or reset old markers as a substitute. [Decision and source references](PHASE3-RATE-RECOVERY-DECISION.md), [manual UX/real-test consent requirements](PHASE3-MANUAL-TAGGING.md).

### 7.13 MusicBrainz slow-response budget (offline review)

Fixed canonical client and HTTPS transport share30,000ms default/maximum for transport start through body EOF/closure, with existing bounded close grace/unknown preservation. Local guards/rate/intent/evidence stay outside that HTTP timer and inside the unchanged120s session parent. Retain max2GET,1.1s gap, knownRetry-After, size limit, no retry/redirect/proxy and fail-closed receipt/lease rules. CLI remains sealed. Official terms and the review-only route to a separately approved new trial are in [30s review](PHASE3-MUSICBRAINZ-30S-REVIEW.md). Old wire/HTTP/clock/RetryAfter unknowns remain unknown; new timeout is no old-lease reset. The finite tag-stage proposal is not connected to actual roots/controllers or proof of stopped I/O.

### 7.14 Explicit conservative successor (offline only)

Preserve strict default recovery. An explicitly pinned conservative policy may retain historical response/Retry-After/clock unknown while requiring complete history/pins, proven process/owned-I/O/pending-write stop, known server limits/current clock/no explicit block, same-root gate and quiescent clients, one continuous monotonic hour after stop/known deadlines, and independently approved residual-risk/new-trial consent. The hour is project policy, NOT unknown-header expiry proof. Reinspect conditions before/after append; keep exclusive successor/approval/receipt/prepared new-run and require reread. All outputs remain executable=false, with max2GET/30s HTTP/120s session/no retry declared but not activated. Existing native journal exact-legacy bridge derives migration IDs from fixed root/controller/approval pins without rewriting old records, and requires the full reviewed consent pin. Native OS proof/real runner remain unconnected. See [minimal path and next read-only scope](PHASE3-CONSERVATIVE-SUCCESSOR.md). Never clear old lease/once/claim, restore old tokens, evade known limits via another root/IP/UA or mistake fake proof for observed stop.

### 7.15 Current-inventory observation checkpoint (offline)

A separate observation checkpoint may bind the currently observed full inventory/independent source and two fresh clock/boot samples, leaving historical trial boot/clock unknown. Validate identity/full-boot/log and continuity only in newly measured anchor windows; do not relax strict legacy validateBoot/proveRestart. Save exactly one exclusive new file, sync/re-read identity/payload/pinned snapshot and retain partials. After a user-chosen full Restart require exact prior start-event correspondence, complete old records/source pins, a different clock instance and current other-owner/pending-write absence. Restart does not prove past-write durability. Separate observed-hour checks retain known server limits and unknown-header risk; no HTTP grant. Default scans include the new checkpoint, comparison excludes only its fixed name. Live root/owner guards, protected cross-Restart snapshot retention and fixed wrapper require review/limited approval before actual use. No real entry opened; [procedure and constraints](PHASE3-OBSERVATION-CHECKPOINT.md).

### 7.16 Fixed observation capture/verify wrapper (offline)

Only a separately reviewed constant private plan/approval may select capture or verify. Verify Node/bootstrap/full compiled/pointer pins before data access, use existing exact legacy import/ACL/independent source guards, reserve one fixed receipt exclusively then create one checkpoint. Receipt privately retains checkpoint FileSnapshot/context/source-tree pins across Restart; reject partial/replacement/canonical-byte/payload or context differences. Exclude exactly checkpoint+receipt only for old-inventory comparison, never old lease/claim/once changes. Post-Restart verification is read-only with current full inventory/source checks and a scoped cooperative-runtime/target-file-sharing owner probe; uninspectable scope/error fails, no broad process collection or global OS-cache/durability assertion. Parent120s/child30s/SIGINT, public template disabled, no HTTP/hour monitoring. Fixed private-copy protection and byte review, filled targets and explicit pre/post limited consent are required before actual use; [commands and limits](PHASE3-OBSERVATION-FIXED-WRAPPER.md).

## 8. Open questions / decisions for later

1. freaccmd 1.1.7 is conditionally selected for the single-DW316 manual scope; broader media/device/lifecycle support remains to verify before unattended use.
2. How to calculate compatible Disc ID and obtain/review multiple MusicBrainz edition matches?
3. Which FLAC tagger reliably writes Vorbis comments and embedded cover art?
4. Which SMB UNC path/account works from unattended Task Scheduler and has appropriate permissions?
5. Destination naming and how to handle compilations, multi-disc releases, Japanese names, and corrections (e.g. KIRINJI vs キリンジ).
6. Storage quality policy A is selected in §6.1. Final automatic-publication thresholds and failure-eject behavior remain to decide; this policy does not authorize publication or implementation.
7. Navidrome scan timing and whether manual scan trigger is available and needed.
8. Is local free disk space sufficient for staging/retry queues? Protect against uncontrolled growth.
9. Should notifications be console/log only first, then Slack after credentials/config are securely supplied?

