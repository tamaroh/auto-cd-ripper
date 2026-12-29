import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, realpath, statfs, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runProcess, type ProcessRunner, type RunOptions } from './process.js';
import type { ProcessResult } from './model.js';

export async function assertPlainLocalPath(value: string): Promise<string> {
  if (!path.isAbsolute(value) || /^(?:\\\\|\/\/)/.test(value)) throw new Error('Use an absolute local path, not a network share');
  const absolute = path.resolve(value), root = path.parse(absolute).root;
  let current = root;
  for (const part of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('Symlink/junction paths are not supported'); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
  return absolute;
}
export class JobStore {
  readonly processRisks: ProcessResult[] = [];
  get needsRecovery(): boolean { return this.processRisks.length > 0; }
  private constructor(readonly directory: string, private readonly runner: ProcessRunner) {}
  static async create(root: string, runner: ProcessRunner = runProcess): Promise<JobStore> {
    const safe = await assertPlainLocalPath(root);
    await mkdir(safe, { recursive: true });
    const canonical = await realpath(safe);
    if (canonical.toLowerCase() !== safe.toLowerCase()) throw new Error('Staging path changed through a reparse point');
    return new JobStore(await mkdtemp(path.join(safe, 'job-')), runner);
  }
  async run(options: RunOptions): Promise<ProcessResult> {
    if (this.needsRecovery) throw new Error('Process activity uncertain; no further native commands before recovery');
    const result = await this.runner(options);
    this.observeProcess(result);
    return result;
  }
  observeProcess(result: ProcessResult): void {
    if (!result.safeToReleaseLock && !this.processRisks.includes(result)) this.processRisks.push(result);
  }
  async record(type: string, detail: unknown): Promise<void> {
    await writeFile(path.join(this.directory, 'events.jsonl'), JSON.stringify({ at: new Date().toISOString(), type, detail }) + '\n', { flag: 'a' });
  }
  async save(name: string, value: unknown): Promise<void> {
    if (!/^[a-z][a-z0-9-]*\.json$/.test(name)) throw new Error('Invalid manifest name');
    await writeFile(path.join(this.directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  }
  async trackDirectory(track: number): Promise<string> {
    if (!Number.isInteger(track) || track < 1 || track > 99) throw new Error('Invalid track number');
    const directory = path.join(this.directory, `track-${String(track).padStart(2, '0')}`);
    await mkdir(directory); // Existing output is an error, never reused or overwritten.
    return directory;
  }
  async inventory(): Promise<unknown[]> {
    const files: unknown[] = [];
    for (const item of await readdir(this.directory, { recursive: true, withFileTypes: true })) {
      if (item.isSymbolicLink()) throw new Error('Unexpected symlink in job');
      if (!item.isFile()) continue;
      const absolute = path.join(item.parentPath, item.name);
      if (/\.(?:flac|temp)$/i.test(item.name)) {
        if (this.needsRecovery) {
          files.push({ path: path.relative(this.directory, absolute), bytes: (await lstat(absolute)).size,
            sha256: null, note: 'Uncertain writer: metadata snapshot only, no hash claimed' });
          continue;
        }
        const hash = createHash('sha256');
        let bytes = 0;
        for await (const chunk of createReadStream(absolute)) { bytes += (chunk as Buffer).length; hash.update(chunk as Buffer); }
        files.push({ path: path.relative(this.directory, absolute), bytes, sha256: hash.digest('hex') });
      }
    }
    return files;
  }
  async requireSpace(samples: number): Promise<void> {
    const fs = await statfs(this.directory, { bigint: true });
    if (fs.bavail * fs.bsize < BigInt(samples) * 8n + 512n * 1024n * 1024n) throw new Error('Insufficient staging space');
  }
}
/** One configured staging root must be shared by all jobs for a device. No stale-lock removal. */
export interface DeviceLease {
  release(): Promise<void>;
  retain(details: unknown): Promise<void>;
}
export async function acquireLock(root: string, deviceId: string): Promise<DeviceLease> {
  const directory = path.join(await assertPlainLocalPath(root), 'locks');
  await assertPlainLocalPath(directory);
  await mkdir(directory, { recursive: true });
  const lock = path.join(directory, createHash('sha256').update(deviceId).digest('hex') + '.lock');
  const handle = await open(lock, 'wx');
  await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
  return {
    release: async () => { await handle.close(); await unlink(lock); },
    retain: async details => {
      try {
        await handle.truncate(0);
        await handle.write(JSON.stringify({ status: 'recovery-required', details }), 0, 'utf8');
        await handle.sync();
      } finally { await handle.close(); } // The lock file deliberately remains.
    },
  };
}
export async function finalizeLease(lease: DeviceLease | undefined, job: JobStore): Promise<void> {
  if (!job.needsRecovery) { await lease?.release(); return; }
  const details = { jobDirectory: job.directory, processes: job.processRisks, lockRetained: Boolean(lease) };
  try { await job.save('recovery-required.json', details); }
  finally { await lease?.retain(details); }
}
