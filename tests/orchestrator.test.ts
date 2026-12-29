import { describe, expect, test, vi } from 'vitest';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { StopControl } from '../src/model.js';
import { runManualRip, type Adapters } from '../src/orchestrator.js';
import { JobStore, acquireLock } from '../src/staging.js';
import { parseToc } from '../src/toc.js';
import { hashFile, verifyFlac } from '../src/verification.js';
import { config, fixture, flacTools, normalAudio, normalProcess, temp, toc } from './helpers.js';

const device = { pnpDeviceId: 'TEST-DEVICE', name: 'TEST DRIVE', drive: 'F:', mediaLoaded: true };
function adapters(overrides: Partial<Adapters> = {}): Adapters {
  return {
    inspect: vi.fn(async () => [device]), toc: vi.fn(async () => toc), prepareEngine: vi.fn(async () => {}),
    rip: vi.fn(async () => ({ ...normalProcess })), verify: vi.fn(async () => ({ ...normalAudio, errors: [] })),
    external: vi.fn(async () => ({ status: 'matched' as const, verificationOffsetSamples: 6, note: 'Mock only' })), ...overrides,
  };
}
const twoToc = parseToc('First track : 1\nLast track : 2\nLength : 300 sectors ( 00:04.00)\nTrack 1 : 150 75 ( 00:01.00)\nTrack 2 : 225 75 ( 00:01.00)\n');

describe('preflight and independent decision gates', () => {
  test.each(['empty', 'wrong-id', 'duplicate', 'other-optical', 'no-audio', 'changed-disc'])('rejects %s before starting a rip', async mode => {
    const root = await temp(), job = await JobStore.create(root), a = adapters();
    if (mode === 'empty') a.inspect = vi.fn(async () => [{ ...device, mediaLoaded: false }]);
    if (mode === 'wrong-id') a.inspect = vi.fn(async () => [{ ...device, pnpDeviceId: 'OTHER' }]);
    if (mode === 'duplicate') a.inspect = vi.fn(async () => [device, device]);
    if (mode === 'other-optical') a.inspect = vi.fn(async () => [device, { ...device, pnpDeviceId: 'OTHER-OPTICAL' }]);
    if (mode === 'no-audio') a.toc = vi.fn(async () => { throw new Error('No actual audio tracks'); });
    if (mode === 'changed-disc') a.toc = vi.fn(async () => twoToc);
    const result = await runManualRip(config(root), a, job);
    expect(result.status).toBe('failed'); expect(a.rip).not.toHaveBeenCalled(); expect(a.prepareEngine).not.toHaveBeenCalled();
    expect(JSON.parse(await readFile(path.join(job.directory, 'result.json'), 'utf8')).status).toBe('failed');
  });
  test('valid but short FLAC fails even with exit 0 and a matched external adapter', async () => {
    const root = await temp(), input = await fixture(44094, root), tools = await flacTools();
    const job = await JobStore.create(root), a = adapters({
      rip: vi.fn(async (_track, _device, directory) => { await copyFile(input.file, path.join(directory, '01.flac')); return normalProcess; }),
      verify: (track, directory, signal) => verifyFlac(tools, path.join(directory, '01.flac'), track.number, directory, signal),
    });
    const originalHash = await hashFile(input.file);
    const result = await runManualRip(config(root), a, job);
    expect(result.status).toBe('failed'); expect(result.issues.join(' ')).toContain('TOC-length');
    expect(a.external).not.toHaveBeenCalled(); // A match cannot override a failed local gate.
    expect(await hashFile(input.file)).toBe(originalHash);
    expect(await readFile(path.join(job.directory, 'track-01', '01.flac'))).toEqual(await readFile(input.file));
  });
  test.each(['not-run', 'unavailable', 'mismatch'] as const)('valid local audio with external %s requires review', async status => {
    const root = await temp(), job = await JobStore.create(root);
    const a = adapters({ external: async () => ({ status, verificationOffsetSamples: null, note: 'Mock only' }) });
    expect((await runManualRip(config(root), a, job)).status).toBe('review-required');
  });
  test('stdout timeout diagnostic fails despite a complete local file and exit 0', async () => {
    const root = await temp(), job = await JobStore.create(root), a = adapters({
      rip: async () => ({ ...normalProcess, stdout: 'timeout; skipping...done.' }),
    });
    expect((await runManualRip(config(root), a, job)).status).toBe('failed');
  });
  test('post-rip TOC change is not success', async () => {
    const root = await temp(), job = await JobStore.create(root);
    const a = adapters({ toc: async (_d, _s, label) => label === 'toc-after' ? twoToc : toc });
    expect((await runManualRip(config(root), a, job)).status).toBe('failed');
  });
  test('unknown extra FLAC is retained and rejected', async () => {
    const root = await temp(), job = await JobStore.create(root);
    const a = adapters({ rip: async (_track, _d, directory) => { await writeFile(path.join(directory, 'extra.flac'), 'not audio'); return normalProcess; } });
    const result = await runManualRip(config(root), a, job);
    expect(result.status).toBe('failed'); expect(result.issues.join(' ')).toContain('Unexpected audio');
    expect(await readFile(path.join(job.directory, 'track-01', 'extra.flac'), 'utf8')).toBe('not audio');
  });
});
describe('stop and preservation', () => {
  test.each(['trackDirectory', 'record'] as const)('stop during slow %s prevents the next spawn', async phase => {
    const root = await temp(), job = await JobStore.create(root), stop = new StopControl(), a = adapters();
    if (phase === 'trackDirectory') {
      const original = job.trackDirectory.bind(job);
      vi.spyOn(job, 'trackDirectory').mockImplementation(async track => {
        const directory = await original(track); await new Promise(r => setTimeout(r, 10)); stop.requestBoundary(); return directory;
      });
    } else {
      const original = job.record.bind(job);
      vi.spyOn(job, 'record').mockImplementation(async (type, detail) => {
        await original(type, detail); if (type === 'track-start') { await new Promise(r => setTimeout(r, 10)); stop.requestBoundary(); }
      });
    }
    const result = await runManualRip(config(root), a, job, stop);
    expect(result.status).toBe('stopped'); expect(a.rip).not.toHaveBeenCalled(); expect(a.verify).not.toHaveBeenCalled();
  });
  test('boundary stop finishes current audio without aborting, then suppresses the next track', async () => {
    const root = await temp(), job = await JobStore.create(root), stop = new StopControl();
    const a = adapters({ toc: async () => twoToc, rip: vi.fn(async (_t, _d, dir, signal) => {
      stop.requestBoundary(); expect(signal.aborted).toBe(false);
      await writeFile(path.join(dir, '01.flac'), 'retained completed artifact'); return normalProcess;
    }) });
    const result = await runManualRip({ ...config(root), expectedToc: twoToc }, a, job, stop);
    expect(a.rip).toHaveBeenCalledTimes(1); expect(a.verify).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('stopped'); expect(a.external).not.toHaveBeenCalled();
    expect(await readFile(path.join(job.directory, 'track-01', '01.flac'), 'utf8')).toBe('retained completed artifact');
  });
  test.each(['cancel', 'deadline'] as const)('%s preserves completed/partial bytes and logs', async reason => {
    const root = await temp(), job = await JobStore.create(root), stop = new StopControl();
    const a = adapters({ toc: async () => twoToc,
      rip: async (track, _d, dir) => {
        await writeFile(path.join(dir, `${String(track.number).padStart(2, '0')}.flac`), track.number === 1 ? 'complete' : 'existing partial');
        await writeFile(path.join(dir, 'engine.stderr.log'), 'retained diagnostic');
        if (track.number === 2) { stop.force(reason); return { ...normalProcess, code: null, termination: reason === 'cancel' ? 'aborted' : 'deadline' }; }
        return normalProcess;
      }, verify: async track => ({ ...normalAudio, track: track.number, errors: [] }),
    });
    const result = await runManualRip({ ...config(root), expectedToc: twoToc }, a, job, stop);
    expect(result.status).toBe(reason === 'cancel' ? 'stopped' : 'failed');
    expect(await readFile(path.join(job.directory, 'track-01', '01.flac'), 'utf8')).toBe('complete');
    expect(await readFile(path.join(job.directory, 'track-02', '02.flac'), 'utf8')).toBe('existing partial');
    expect(await readFile(path.join(job.directory, 'track-02', 'engine.stderr.log'), 'utf8')).toBe('retained diagnostic');
    expect(await readFile(path.join(job.directory, 'inventory.json'), 'utf8')).toContain('sha256');
  });
  test('single-root drive lock rejects a concurrent job, then releases only its own lock', async () => {
    const root = await temp(), release = await acquireLock(root, 'DEVICE');
    await expect(acquireLock(root, 'DEVICE')).rejects.toThrow();
    const other = await acquireLock(root, 'OTHER'); await other.release(); await release.release();
    const again = await acquireLock(root, 'DEVICE'); await again.release();
  });
});
