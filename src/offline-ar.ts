import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Config } from './config.js';
import { StopControl, notRun, type AudioCheck } from './model.js';
import { AR_PCM, ArV2Accumulator, type ArCalculation } from './ar-v2.js';
import { planArV2 } from './ar-plan.js';
import { hashFile, verifyFlac } from './verification.js';
import { assertPlainLocalPath, acquireLock, finalizeLease, type DeviceLease, type JobStore } from './staging.js';

interface Snapshot { file: string; sha256: string; bytes: number; device: string; inode: string; modified: string; changed: string }
interface InputFile { track: number; file: string; expectedHash: string; expectedBytes: number }
export interface OfflineArResult {
  kind: 'offline-ar-v2'; status: 'review-required' | 'failed' | 'stopped'; calculationValid: boolean;
  calculation: ArCalculation | null; audio: AudioCheck[]; issues: string[];
  external: typeof notRun; ctdb: 'not-run'; publicationImplemented: false;
}
async function snapshot(file: string, signal: AbortSignal): Promise<Snapshot> {
  await assertPlainLocalPath(file);
  const before = await lstat(file, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.size <= 0 || before.size > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Input must be a nonempty regular local file');
  const sha256 = await hashFile(file, signal), after = await lstat(file, { bigint: true });
  if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) throw new Error('File changed while hashing');
  return { file, sha256, bytes: Number(after.size), device: String(after.dev), inode: String(after.ino),
    modified: String(after.mtimeNs), changed: String(after.ctimeNs) };
}
function object(value: unknown): Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid source manifest object');
  return value as Record<string,unknown>;
}
async function smallJson(file: string, signal: AbortSignal): Promise<unknown> {
  await assertPlainLocalPath(file);
  const info = await lstat(file);
  if (!info.isFile() || info.size > 256 * 1024) throw new Error('Invalid source job manifest');
  return JSON.parse((await readFile(file, { encoding: 'utf8', signal })).replace(/^\uFEFF/, ''));
}
async function snapshots(files: string[], signal: AbortSignal): Promise<Snapshot[]> {
  const settled = await Promise.allSettled(files.map(f=>snapshot(f,signal)));
  const failure = settled.find(r=>r.status==='rejected');
  if (failure?.status==='rejected') throw failure.reason;
  return settled.map(r=>{ if(r.status!=='fulfilled') throw new Error('Snapshot failed'); return r.value; });
}

/** Read completed Phase 2 job files only. No optical, network or PCM-file capability. */
export async function runOfflineAr(config: Config, inputJob: string, offset: number, job: JobStore,
  stop = new StopControl()): Promise<OfflineArResult> {
  planArV2(config.expectedToc, offset);
  const source = await assertPlainLocalPath(path.resolve(inputJob));
  // CLI proves staging is Fixed. This MVP also confines source/tools to that volume.
  const volume = path.parse(config.stagingRoot).root.toLowerCase();
  if ([source,config.tools.flac,config.tools.metaflac].some(f=>path.parse(f).root.toLowerCase()!==volume))
    throw new Error('Offline source and tools must share the verified local staging volume');
  if (source === job.directory) throw new Error('Input and output jobs must differ');
  const result: OfflineArResult = { kind: 'offline-ar-v2', status: 'failed', calculationValid: false,
    calculation: null, audio: [], issues: [], external: notRun, ctdb: 'not-run', publicationImplemented: false };
  const guard = (): void => { if (stop.requested || stop.signal.aborted) throw new Error('Offline verification stopped/deadline'); };
  const timer = setTimeout(() => stop.force('deadline'), Math.min(config.jobTimeoutMs, 600_000));
  let lease: DeviceLease | undefined;
  try {
    lease = await acquireLock(config.stagingRoot, 'offline-ar:' + source.toLowerCase());
    guard();
    await job.save('offline-request.json',{ inputJob:source,toc:config.expectedToc,storageReadOffsetSamples:0,verificationOffsetSamples:offset });
    const manifests = ['request.json','inventory.json','tools.json','result.json'].map(n => path.join(source,n));
    const manifestBefore = await snapshots(manifests, stop.signal);
    const request = object(await smallJson(manifests[0]!, stop.signal)), rawInventory = await smallJson(manifests[1]!, stop.signal);
    const tools = object(await smallJson(manifests[2]!, stop.signal)), prior = object(await smallJson(manifests[3]!, stop.signal));
    if (request.policy !== 'A' || request.storageReadOffsetSamples !== 0 ||
        JSON.stringify(request.expectedToc) !== JSON.stringify(config.expectedToc) || typeof prior.status !== 'string' ||
        !['review-required','validated'].includes(prior.status) || !Array.isArray(rawInventory)) throw new Error('Source job/approved TOC not proven');
    const inventory = rawInventory.map(object);
    const expectedDirectories = config.expectedToc.tracks.map(t => 'track-' + String(t.number).padStart(2,'0'));
    const actualDirectories = (await readdir(source)).filter(n => n.startsWith('track-')).sort();
    if (JSON.stringify(actualDirectories) !== JSON.stringify(expectedDirectories)) throw new Error('Source track set/order mismatch');
    const inputs: InputFile[] = config.expectedToc.tracks.map(t => {
      const n = String(t.number).padStart(2,'0'), relative = `track-${n}/${n}.flac`;
      const matches = inventory.filter(f => typeof f.path === 'string' && f.path.replace(/\\/g,'/') === relative), entry = matches[0];
      if (matches.length !== 1 || !entry || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256) ||
          typeof entry.bytes !== 'number' || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0)
        throw new Error('Missing/duplicate/unhashed source audio');
      return { track: t.number, file: path.join(source,relative), expectedHash: entry.sha256, expectedBytes: entry.bytes };
    });
    const expectedPaths = new Set(inputs.map(i => path.relative(source,i.file).replace(/\\/g,'/')));
    for (const f of inventory) {
      const name = typeof f.path === 'string' ? f.path.replace(/\\/g,'/') : '';
      if (!expectedPaths.has(name) && !(name.endsWith('.temp') && f.bytes === 0 && expectedPaths.has(name.slice(0,-5))))
        throw new Error('Unexpected/incomplete source inventory');
    }
    for (const input of inputs) {
      const n = String(input.track).padStart(2,'0'), directory = path.dirname(input.file);
      const allowed = new Set([`${n}.flac`,`${n}.flac.temp`,'engine.stdout.log','engine.stderr.log',
        `metadata-${input.track}.stdout.log`,`metadata-${input.track}.stderr.log`,`decode-${input.track}.stderr.log`]);
      for (const name of await readdir(directory)) {
        const info = await lstat(path.join(directory,name));
        if (!allowed.has(name) || !info.isFile() || info.isSymbolicLink() || (name.endsWith('.temp') && info.size !== 0))
          throw new Error('Unexpected source track content');
      }
    }
    const toolFiles = [config.tools.flac,config.tools.metaflac];
    const toolBefore = await snapshots(toolFiles,stop.signal);
    if (toolBefore[0]!.sha256 !== tools.flacSHA256 || toolBefore[1]!.sha256 !== tools.metaflacSHA256)
      throw new Error('Independent tool differs from the source job pinned hash');
    const before = await snapshots(inputs.map(i=>i.file),stop.signal);
    if (before.some((s,i) => s.sha256 !== inputs[i]!.expectedHash || s.bytes !== inputs[i]!.expectedBytes))
      throw new Error('Source FLAC differs from retained job inventory');
    await job.save('offline-before.json',{ manifests:manifestBefore,tools:toolBefore,files:before });
    const sink = new ArV2Accumulator(config.expectedToc,offset,AR_PCM,stop.signal);
    for (const track of config.expectedToc.tracks) {
      guard();
      const directory = await job.trackDirectory(track.number), input = inputs[track.number-1]!;
      await job.record('offline-track-start',{ track:track.number }); guard();
      const audio = await verifyFlac(config.tools,input.file,track.number,directory,stop.signal,job.run.bind(job),{
        expectedSamples:track.expectedSamples, timeoutMs:Math.min(config.trackTimeoutMs,120_000),
        consume:chunk=>{ guard(); sink.write(track.number,chunk); },
      });
      result.audio.push(audio);
      await job.record('offline-track-end',{ track:track.number,audio }); guard();
      if (job.needsRecovery || !audio.decodeOk || !audio.md5Matches || audio.errors.length || audio.sha256 !== input.expectedHash ||
          audio.declaredSamples !== track.expectedSamples || audio.decodedSamples !== track.expectedSamples ||
          audio.sampleRate !== 44100 || audio.bits !== 16 || audio.channels !== 2)
        throw new Error('Independent audio/process/source check failed');
      sink.endTrack(track.number);
    }
    guard();
    const after = await snapshots(inputs.map(i=>i.file),stop.signal);
    const manifestAfter = await snapshots(manifests,stop.signal);
    const toolAfter = await snapshots(toolFiles,stop.signal);
    await job.save('offline-after.json',{ manifests:manifestAfter,tools:toolAfter,files:after });
    if (JSON.stringify(before)!==JSON.stringify(after) || JSON.stringify(manifestBefore)!==JSON.stringify(manifestAfter) ||
        JSON.stringify(toolBefore)!==JSON.stringify(toolAfter)) throw new Error('Source/tool/manifest changed during offline verification');
    // Completion checkpoint: every awaited read/journal above must pass before acceptance.
    guard(); result.calculation = sink.finish(); result.calculationValid = true; result.status = 'review-required';
    result.issues.push('Offline numeric calculation only; AR/CTDB comparison not run');
  } catch (e) {
    result.status = stop.requested && stop.forcedReason !== 'deadline' ? 'stopped' : 'failed';
    result.calculation = null; result.calculationValid = false; result.issues.push(String(e));
    await job.record('offline-error',{ message:String(e) });
  } finally {
    clearTimeout(timer);
    try { await job.save('result.json',result); }
    finally { await finalizeLease(lease,job); }
  }
  return result;
}
