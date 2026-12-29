import type { Config } from './config.js';
import type { Assessment, AudioCheck, Device, ExternalCheck, ProcessResult, Toc, TocTrack, TrackRun } from './model.js';
import { notRun, StopControl } from './model.js';
import { assess } from './assessment.js';
import { sameToc } from './toc.js';
import type { JobStore } from './staging.js';

export interface Adapters {
  inspect(signal: AbortSignal): Promise<Device[]>;
  toc(device: Device, signal: AbortSignal, label: string): Promise<Toc>;
  prepareEngine(device: Device, signal: AbortSignal): Promise<void>;
  rip(track: TocTrack, device: Device, directory: string, signal: AbortSignal, canStart: () => boolean): Promise<ProcessResult>;
  verify(track: TocTrack, directory: string, signal: AbortSignal): Promise<AudioCheck>;
  external?(toc: Toc, checks: AudioCheck[], signal: AbortSignal): Promise<ExternalCheck>;
}
export async function identify(config: Config, adapters: Adapters, signal: AbortSignal): Promise<Device> {
  const devices = await adapters.inspect(signal);
  const matches = devices.filter(d => d.pnpDeviceId === config.device.pnpDeviceId);
  if (devices.length !== 1 || matches.length !== 1 || matches[0]!.name !== config.device.name || !/^[A-Z]:$/i.test(matches[0]!.drive))
    throw new Error('Pinned optical device is not uniquely identified');
  if (!matches[0]!.mediaLoaded) throw new Error('No media in the pinned device');
  return matches[0]!;
}
export async function runManualRip(config: Config, adapters: Adapters, job: JobStore,
  stop = new StopControl()): Promise<Assessment> {
  const runs: TrackRun[] = [];
  let external: ExternalCheck = notRun, tocUnchanged = false, unexpectedFiles = false;
  const timer = setTimeout(() => stop.force('deadline'), config.jobTimeoutMs);
  try {
    await job.save('request.json', { expectedToc: config.expectedToc, policy: 'A', storageReadOffsetSamples: 0 });
    const firstDevice = await identify(config, adapters, stop.signal);
    const initial = await adapters.toc(firstDevice, stop.signal, 'toc-before');
    if (!sameToc(initial, config.expectedToc)) throw new Error('Inserted disc differs from the explicitly approved TOC');
    await job.requireSpace(initial.tracks.reduce((n, t) => n + t.expectedSamples, 0));
    if (!stop.requested) await adapters.prepareEngine(firstDevice, stop.signal);
    for (const track of initial.tracks) {
      if (stop.requested) break;
      const device = await identify(config, adapters, stop.signal);
      if (!sameToc(await adapters.toc(device, stop.signal, `toc-pre-${track.number}`), initial)) throw new Error('Disc changed before track');
      if (stop.requested) break;
      const directory = await job.trackDirectory(track.number);
      await job.record('track-start', { track: track.number });
      if (stop.requested) break;
      const process = await adapters.rip(track, device, directory, stop.signal, () => !stop.requested);
      if (process.processState === 'not-started' && stop.requested) {
        await job.record('track-not-started', { track: track.number, process });
        break;
      }
      if (!process.safeToReleaseLock || job.needsRecovery) {
        job.observeProcess(process);
        runs.push({ track: track.number, process, audio: null });
        await job.record('process-uncertain', process);
        throw new Error('Uncertain process/stdio; retain lock and do not start further tools');
      }
      // Validate whatever remains, even after exit 0, deadline, abort or diagnostics.
      const audio = await adapters.verify(track, directory, stop.signal);
      runs.push({ track: track.number, process, audio });
      await job.record('track-end', { track: track.number, process, audio });
      const partial = assess({ toc: { ...initial, tracks: [track] }, runs: [runs.at(-1)!], external: notRun,
        stopped: stop.requested, deadline: stop.forcedReason === 'deadline', tocUnchanged: true, unexpectedFiles: false });
      if (partial.status === 'failed' || partial.status === 'stopped') break;
    }
    // A fresh read is only attempted if a forced cancel/deadline did not abort the adapters.
    if (!stop.signal.aborted && !job.needsRecovery) {
      const lastDevice = await identify(config, adapters, stop.signal);
      tocUnchanged = sameToc(await adapters.toc(lastDevice, stop.signal, 'toc-after'), initial);
    }
    const inventory = await job.inventory() as { path: string; bytes: number }[];
    const expectedPaths = new Set(runs.map(r => `track-${String(r.track).padStart(2, '0')}/${String(r.track).padStart(2, '0')}.flac`));
    unexpectedFiles = inventory.some(f => {
      const name = f.path.replace(/\\/g, '/');
      return name.endsWith('.temp') ? f.bytes !== 0 || !expectedPaths.has(name.slice(0, -5)) : !expectedPaths.has(name);
    });
    await job.save('inventory.json', inventory);
    const local = assess({ toc: initial, runs, external, stopped: stop.requested,
      deadline: stop.forcedReason === 'deadline', tocUnchanged, unexpectedFiles });
    if (local.status === 'review-required' && adapters.external)
      external = await adapters.external(initial, runs.flatMap(r => r.audio ? [r.audio] : []), stop.signal);
  } catch (e) {
    await job.record('error', { message: String(e) });
    try { await job.save('inventory.json', await job.inventory()); } catch { /* An earlier inventory may already exist; never replace or delete artifacts. */ }
    // No expected output is fabricated and no original/partial file is removed.
    const failed = assess({ toc: config.expectedToc, runs, external, stopped: stop.requested,
      deadline: stop.forcedReason === 'deadline', tocUnchanged: false, unexpectedFiles });
    failed.issues.push(String(e));
    await job.save('result.json', failed);
    return failed;
  } finally { clearTimeout(timer); }
  const result = assess({ toc: config.expectedToc, runs, external, stopped: stop.requested,
    deadline: stop.forcedReason === 'deadline', tocUnchanged, unexpectedFiles });
  await job.save('result.json', result);
  return result;
}
