import { mkdir, mkdtemp, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { runProcess } from '../src/process.js';
import { parseToc } from '../src/toc.js';
import type { Config } from '../src/config.js';
import type { AudioCheck, ProcessResult } from '../src/model.js';

export const tocText = 'First track : 1\nLast track : 1\nLength : 225 sectors ( 00:03.00)\nTrack 1 : 150 75 ( 00:01.00)\n';
export const toc = parseToc(tocText);
export const normalProcess: ProcessResult = { code: 0, signal: null, termination: 'none', stdout: 'done', stderr: '', error: null,
  pid: 123, processState: 'exited', drainComplete: true, safeToReleaseLock: true };
export const normalAudio: AudioCheck = { track: 1, decodeOk: true, sampleRate: 44100, bits: 16, channels: 2,
  declaredSamples: 44100, decodedSamples: 44100, md5Matches: true, sha256: 'fixture', errors: [] };
export async function temp(): Promise<string> {
  const root = path.resolve('.test-tmp');
  await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, 'case-'));
}
async function findTool(name: string, variable: string): Promise<string> {
  const explicit = process.env[variable];
  if (explicit) { await access(explicit); return path.resolve(explicit); }
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    const executable = path.join(directory, name + (process.platform === 'win32' ? '.exe' : ''));
    try { await access(executable); return executable; } catch { /* Keep looking on PATH. */ }
  }
  throw new Error(`${variable} must point to the independent Xiph ${name} executable; real-FLAC regressions are not skipped`);
}
export async function flacTools(): Promise<{ flac: string; metaflac: string }> {
  return { flac: await findTool('flac', 'FLAC_TEST_EXE'), metaflac: await findTool('metaflac', 'METAFLAC_TEST_EXE') };
}
export async function fixture(frames: number, parent: string): Promise<{ file: string; directory: string }> {
  const directory = await mkdtemp(path.join(parent, 'audio-'));
  const raw = path.join(directory, 'synthetic-silence.raw'), file = path.join(directory, '01.flac');
  // Silence is synthetic non-music, not derived from any user CD or recording.
  await writeFile(raw, Buffer.alloc(frames * 4), { flag: 'wx' });
  const tools = await flacTools();
  const result = await runProcess({ executable: tools.flac,
    args: ['--silent', '--force-raw-format', '--endian=little', '--sign=signed', '--channels=2', '--bps=16', '--sample-rate=44100', '-o', file, raw],
    timeoutMs: 30_000 });
  if (result.code !== 0 || result.termination !== 'none') throw new Error('Fixture encoding failed: ' + result.stderr);
  return { file, directory };
}
export function config(root: string): Config {
  return { stagingRoot: root, device: { pnpDeviceId: 'TEST-DEVICE', name: 'TEST DRIVE', engineName: 'TEST DRIVE' },
    tools: { freacDirectory: root, discid: path.join(root, 'unused.exe'), flac: path.join(root, 'unused.exe'),
      metaflac: path.join(root, 'unused.exe'), powershell: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') },
    expectedToc: toc, trackTimeoutMs: 30_000, jobTimeoutMs: 30_000 };
}
