#!/usr/bin/env node
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { readConfig } from './config.js';
import { assess } from './assessment.js';
import { StopControl, notRun } from './model.js';
import { identify, runManualRip } from './orchestrator.js';
import { checkLocalVolume, nativeAdapters } from './native.js';
import { JobStore, acquireLock, finalizeLease, type DeviceLease } from './staging.js';
import { parseToc, sameToc } from './toc.js';
import { verifyFlac } from './verification.js';
import { parseDevices, readWindowsState } from './windows.js';
import { runOfflineAr } from './offline-ar.js';
import { metadataMain } from './metadata/command.js';
import { prepareMetadataMain } from './metadata/prepare.js';
import { authorizedMetadataEntry } from './metadata/authorized.js';
const help = `auto-cd-ripper (Phase 2 manual CLI)
  devices                         read-only Windows device identities
  probe --config FILE             pin device and compare the approved TOC; no extraction
  rip --config FILE               all approved tracks to a NEW local job; no publication
  validate --config FILE --toc FILE --audio-dir DIR
                                  read-only FLAC/TOC checks; logs in a NEW staging job
  offline-ar --config FILE --input-job DIR --offset SAMPLES
                                  existing job FLAC to offline numbers only; no DB query
  metadata --request FILE --request-sha256 HASH --private-root DIR
                                  sealed pending review; no input reads or network in normal CLI
  metadata-prepare --source-job DIR --validation-job DIR --private-root DIR
                                  sealed pending review; private request preparation only after review
  metadata-authorized-prepare --settings FILE --settings-sha256 HASH
                                  sealed during offline deadline review; no private input access
  metadata-authorized-run --settings FILE --settings-sha256 HASH
                                  sealed during offline deadline review; no native lookup
  tag                             sealed pending review; fixture-injected copy/tag slice only
  manual-tag                      sealed pending review; local manual-record fixture only

Ctrl+C:
  rip: first Ctrl+C finishes the current track; second forces only the owned process.
  validate: first Ctrl+C finishes the current file; second forces only the owned process.
  offline-ar: first Ctrl+C cancels the owned read-only decoder; partial numbers are invalid.
  metadata-authorized-*: first Ctrl+C aborts preparation/request; evidence/unknown lease retained.
Exit: 0 probe/devices, 1 failed, 2 review-required, 3 stopped.
Exit 2 can mean complete local checks/offline numbers with no fresh AR/CTDB match.
It never authorizes automatic publication. External DB verification is deferred.
No online verifier, tags, eject, watcher, service or SMB publication in this slice.
`;
function options(args: string[]): Map<string, string> {
  const result = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!key?.startsWith('--') || !value || value.startsWith('--') || result.has(key)) throw new Error('Invalid/duplicate CLI option');
    if (!['--config', '--toc', '--audio-dir', '--input-job', '--offset'].includes(key)) throw new Error('Unknown CLI option: ' + key);
    result.set(key, value);
  }
  return result;
}
const stop = new StopControl();
const interrupt = (unit: 'track' | 'file'): void => {
  if (!stop.requested) { stop.requestBoundary(); process.stderr.write(`Stop requested; waiting for the current ${unit}.\n`); }
  else { stop.force('cancel'); process.stderr.write('Forced stop requested; preserving remaining files/logs.\n'); }
};
async function main(args: string[]): Promise<number> {
  const [command, ...rest] = args;
  if (!command || command === '--help' || command === 'help') { process.stdout.write(help); return 0; }
  if (command === 'tag'||command==='manual-tag') {process.stdout.write(JSON.stringify({kind:'tagging',status:'disabled-pending-review',publicationImplemented:false})+'\n');return 1;}
  if (command === 'metadata') return metadataMain(rest);
  if (command === 'metadata-prepare') return prepareMetadataMain(rest);
  if (command === 'metadata-authorized-prepare'||command==='metadata-authorized-run')
    return authorizedMetadataEntry(command==='metadata-authorized-prepare'?'prepare':'run',rest);
  if (command === 'devices') {
    if (rest.length) throw new Error('devices takes no arguments');
    const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    process.stdout.write(JSON.stringify(parseDevices(await readWindowsState(executable, 'Devices')), null, 2) + '\n');
    return 0;
  }
  if (!['probe', 'rip', 'validate', 'offline-ar'].includes(command)) throw new Error('Unknown command; use --help');
  const flags = options(rest), configFile = flags.get('--config');
  if (!configFile) throw new Error('--config is required');
  if (['probe','rip'].includes(command) && flags.size !== 1) throw new Error('probe/rip only accept --config');
  const config = await readConfig(configFile);
  // Volume check reads DriveInfo only. validate never queries optical devices.
  await checkLocalVolume(config);
  const job = await JobStore.create(config.stagingRoot);
  process.stdout.write(JSON.stringify({ jobDirectory: job.directory }) + '\n');
  const interruptHandler = command === 'offline-ar' ? () => {
    stop.force('cancel'); process.stderr.write('Offline verification cancel requested; preserving evidence.\n');
  } : () => interrupt(command === 'validate' ? 'file' : 'track');
  process.on('SIGINT', interruptHandler);
  let lease: DeviceLease | undefined;
  try {
    if (command === 'offline-ar') {
      const input = flags.get('--input-job'), rawOffset = flags.get('--offset');
      if (!input || !rawOffset || !/^-?(0|[1-9]\d*)$/.test(rawOffset) || flags.size !== 3)
        throw new Error('offline-ar requires --config, --input-job and explicit integer --offset');
      const result = await runOfflineAr(config,input,Number(rawOffset),job,stop);
      // Actual CRCs/PCM hashes/IDs remain only in the private job result, not console output.
      process.stdout.write(JSON.stringify({ kind:result.kind,status:result.status,calculationValid:result.calculationValid,
        tracks:result.audio.length,external:'not-run',ctdb:result.ctdb,publicationImplemented:false })+'\n');
      return result.status === 'failed' ? 1 : result.status === 'stopped' ? 3 : 2;
    }
    if (command === 'validate') {
      const tocFile = flags.get('--toc'), audioDirectory = flags.get('--audio-dir');
      if (!tocFile || !audioDirectory || flags.size !== 3) throw new Error('validate requires --config, --toc and --audio-dir');
      const toc = parseToc(await readFile(tocFile, 'utf8'));
      if (!sameToc(toc, config.expectedToc)) throw new Error('Validation TOC differs from approved TOC');
      const expectedNames = new Set(toc.tracks.map(t => String(t.number).padStart(2, '0') + '.flac'));
      let unexpectedFiles = false;
      for (const name of await readdir(audioDirectory)) {
        const info = await lstat(path.join(audioDirectory, name));
        const emptyKnownTemp = name.endsWith('.flac.temp') && expectedNames.has(name.slice(0, -5)) && info.size === 0;
        if (!info.isFile() || info.isSymbolicLink() || (!expectedNames.has(name) && !emptyKnownTemp)) unexpectedFiles = true;
      }
      const runs = [];
      for (const track of toc.tracks) {
        if (stop.requested) break;
        const audio = await verifyFlac(config.tools, path.join(path.resolve(audioDirectory), String(track.number).padStart(2, '0') + '.flac'), track.number, job.directory, stop.signal, job.run.bind(job));
        runs.push({ track: track.number, audio, process: { code: 0, signal: null, termination: 'none' as const,
          stdout: '', stderr: '', error: null, pid: null, processState: 'not-started' as const, drainComplete: true, safeToReleaseLock: true } });
      }
      const result = assess({ toc, runs, external: notRun, stopped: stop.requested,
        deadline: false, tocUnchanged: true, unexpectedFiles });
      await job.save('result.json', result);
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      return result.status === 'failed' ? 1 : result.status === 'stopped' ? 3 : 2;
    }
    lease = await acquireLock(config.stagingRoot, config.device.pnpDeviceId);
    const adapters = nativeAdapters(config, job);
    if (command === 'probe') {
      const device = await identify(config, adapters, stop.signal);
      const toc = await adapters.toc(device, stop.signal, 'probe-toc');
      if (!sameToc(toc, config.expectedToc)) throw new Error('Disc differs from approved TOC');
      await job.save('probe.json', { device, toc, extractionAttempted: false });
      process.stdout.write(JSON.stringify({ identified: true, extractionAttempted: false }) + '\n');
      return 0;
    }
    const result = await runManualRip(config, adapters, job, stop);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return { validated: 0, failed: 1, 'review-required': 2, stopped: 3 }[result.status];
  } catch (e) {
    await job.record('cli-error', { message: String(e) });
    await job.save('failure.json', { status: 'failed', message: String(e), publicationImplemented: false });
    throw e;
  } finally { process.off('SIGINT', interruptHandler); if (command !== 'offline-ar') await finalizeLease(lease, job); }
}
main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(e => {
  process.stderr.write(String(e) + '\n'); process.exitCode = 1;
});
