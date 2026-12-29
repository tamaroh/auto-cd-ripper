import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { runProcess, type ProcessRunner } from './process.js';
import type { AudioCheck } from './model.js';
export interface FlacTools { flac: string; metaflac: string }
export async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
/** Reads only; never writes PCM, tags or the supplied FLAC. */
export async function verifyFlac(tools: FlacTools, file: string, track: number,
  logs: string, signal?: AbortSignal, runner: ProcessRunner = runProcess): Promise<AudioCheck> {
  const errors: string[] = [];
  const base = { track, decodeOk: false, sampleRate: 0, bits: 0, channels: 0, declaredSamples: 0,
    decodedSamples: 0, md5Matches: false, sha256: '', errors };
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size === 0) throw new Error('Missing/empty/nonregular FLAC');
    base.sha256 = await hashFile(file);
    const common = { timeoutMs: 120_000, ...(signal ? { signal } : {}) };
    const metadata = await runner({ ...common, executable: tools.metaflac,
      args: ['--no-filename', '--show-sample-rate', '--show-bps', '--show-channels', '--show-total-samples', '--show-md5sum', file],
      stdoutFile: path.join(logs, `metadata-${track}.stdout.log`), stderrFile: path.join(logs, `metadata-${track}.stderr.log`) });
    const lines = metadata.stdout.trim().split(/\r?\n/);
    if (metadata.code !== 0 || metadata.termination !== 'none' || !metadata.safeToReleaseLock || metadata.error || metadata.stderr.trim() || lines.length !== 5 ||
        !lines.slice(0, 4).every(x => /^\d+$/.test(x)) || !/^[a-f0-9]{32}$/i.test(lines[4]!))
      throw new Error('Independent metadata query failed');
    base.sampleRate = Number(lines[0]); base.bits = Number(lines[1]); base.channels = Number(lines[2]); base.declaredSamples = Number(lines[3]);
    const pcmMD5 = createHash('md5');
    let decodedBytes = 0;
    const decode = await runner({ ...common, executable: tools.flac,
      args: ['--decode', '--stdout', '--force-raw-format', '--endian=little', '--sign=signed', file],
      captureStdout: false, onStdout: chunk => { decodedBytes += chunk.length; pcmMD5.update(chunk); },
      stderrFile: path.join(logs, `decode-${track}.stderr.log`) });
    const bytesPerFrame = base.bits / 8 * base.channels;
    base.decodedSamples = decodedBytes / bytesPerFrame;
    base.decodeOk = decode.code === 0 && decode.termination === 'none' && decode.error === null && decode.safeToReleaseLock &&
      bytesPerFrame > 0 && Number.isSafeInteger(base.decodedSamples);
    base.md5Matches = pcmMD5.digest('hex') === lines[4]!.toLowerCase();
    if (/\b(?:error|warning)\b/i.test(decode.stderr)) errors.push('Independent decoder diagnostic requires review');
    if (!base.decodeOk) errors.push('Full independent PCM decode failed');
    if (!base.md5Matches) errors.push('Decoded PCM MD5 differs from STREAMINFO');
    if (await hashFile(file) !== base.sha256) errors.push('FLAC changed during verification');
  } catch (e) { errors.push(String(e)); }
  return base;
}
