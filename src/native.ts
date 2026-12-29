import { cp, lstat, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Config } from './config.js';
import type { Adapters } from './orchestrator.js';
import type { Device, ProcessResult } from './model.js';
import { runProcess } from './process.js';
import { parseToc } from './toc.js';
import { hashFile, verifyFlac } from './verification.js';
import { JobStore, assertPlainLocalPath } from './staging.js';
import { parseDevices, readWindowsState } from './windows.js';

const engineHash = '42cb5d046d743385fed6040ae4f0de05a0a655437a342541202283f356990a3c';
const tocHash = 'c691225a08e2efee27e85bc71ce75de50eba79ecce66a84d6666cf6daa4bcc44';
const tocDllHash = 'f8c8fcbe635ec5826d3fd5b460b4a710892a804584fc2cf7e4da152bdd9de984';
export const profile = `<?xml version="1.0" encoding="UTF-8"?>
<ConfigFile><configuration name="default"/><configuration name="BoCA::phase2-manual">
<section name="Ripper"><value name="CDParanoia">1</value><value name="CDParanoiaMode">3</value>
<value name="SwapChannels">0</value><value name="JitterCorrection">0</value>
<value name="AutoReadContents">0</value><value name="AutoRip">0</value><value name="EjectAfterRipping">0</value>
<value name="ReadCDText">0</value><value name="ReadCDPlayerIni">0</value><value name="ReadISRC">0</value></section>
<section name="Processing"><value name="EnableProcessing">0</value></section>
<section name="freedb"><value name="AutoCDDBQueries">0</value></section>
<section name="AccurateRip"><value name="Enabled">0</value></section>
</configuration></ConfigFile>\n`;
export function selectEnginePath(stdout: string, expectedName: string): string {
  const rows = [...stdout.matchAll(/^\s*\d+\s+(\d+:\d+:\d+)\s+([^\r\n]+)$/gm)]
    .filter(m => m[2]!.trim() === expectedName);
  if (rows.length !== 1) throw new Error('Engine drive mapping missing or ambiguous');
  return rows[0]![1]!;
}
function requireProcess(result: ProcessResult, label: string): void {
  if (result.code !== 0 || result.termination !== 'none' || result.error || result.stderr.trim())
    throw new Error(`${label} failed: ${result.stderr || result.error || result.termination}`);
}
export async function checkLocalVolume(config: Config): Promise<void> {
  const result = await readWindowsState(config.tools.powershell, 'Volume', undefined, config.stagingRoot);
  if (!result || typeof result !== 'object' || (result as Record<string, unknown>).driveType !== 'Fixed')
    throw new Error('Staging requires a local fixed volume, not a mapped/network/removable drive');
}
export function nativeAdapters(config: Config, job: JobStore): Adapters {
  const engineDirectory = path.join(job.directory, 'engine');
  let enginePath = '';
  let engineReady = false;
  const command = async (label: string, executable: string, args: string[], signal: AbortSignal, cwd?: string): Promise<ProcessResult> =>
    runProcess({ executable, args, signal, timeoutMs: 30_000, ...(cwd ? { cwd } : {}),
      stdoutFile: path.join(job.directory, label + '.stdout.log'), stderrFile: path.join(job.directory, label + '.stderr.log') });
  return {
    inspect: async signal => parseDevices(await readWindowsState(config.tools.powershell, 'Devices', signal)),
    toc: async (device, signal, label) => {
      if (await hashFile(config.tools.discid) !== tocHash ||
          await hashFile(path.join(path.dirname(config.tools.discid), 'discid.dll')) !== tocDllHash)
        throw new Error('Only the Phase 1 checked libdiscid 0.7.0 binaries are supported');
      const result = await command(label, config.tools.discid, [device.drive], signal);
      requireProcess(result, 'Independent TOC');
      return parseToc(result.stdout);
    },
    prepareEngine: async (_device: Device, signal) => {
      await assertPlainLocalPath(config.tools.freacDirectory);
      if (await hashFile(path.join(config.tools.freacDirectory, 'freaccmd.exe')) !== engineHash)
        throw new Error('Only the Phase 1 checked freaccmd 1.1.7 x64 binary is supported');
      await cp(config.tools.freacDirectory, engineDirectory, { recursive: true, errorOnExist: true, force: false,
        filter: async source => {
          if ((await lstat(source)).isSymbolicLink()) throw new Error('Portable engine contains a symlink');
          return path.basename(source).toLowerCase() !== 'freac.xml';
        } });
      await writeFile(path.join(engineDirectory, 'freac.xml'), profile, { flag: 'wx' });
      const executable = path.join(engineDirectory, 'freaccmd.exe');
      const result = await command('engine-drives', executable, ['--list-drives'], signal, engineDirectory);
      requireProcess(result, 'Engine drive listing');
      enginePath = selectEnginePath(result.stdout, config.device.engineName);
      const configs = await command('engine-configs', executable, ['--list-configs'], signal, engineDirectory);
      requireProcess(configs, 'Engine profile listing');
      if (!/^\s*phase2-manual\s*$/m.test(configs.stdout)) throw new Error('Isolated profile not recognized');
      await job.save('tools.json', { engineSHA256: engineHash, profileSHA256: await hashFile(path.join(engineDirectory, 'freac.xml')),
        discidSHA256: tocHash, flacSHA256: await hashFile(config.tools.flac), metaflacSHA256: await hashFile(config.tools.metaflac) });
      engineReady = true;
    },
    rip: async (track, _device, directory, signal) => {
      if (!engineReady) throw new Error('Engine was not prepared');
      const result = await runProcess({ executable: path.join(engineDirectory, 'freaccmd.exe'), cwd: engineDirectory,
        args: ['--config=phase2-manual', '--encoder=flac', `--drive=${enginePath}`, `--track=${track.number}`,
          '--timeout=600', '--threads=1', '-d', directory, '--pattern=<track>'],
        timeoutMs: config.trackTimeoutMs, signal, stdoutFile: path.join(directory, 'engine.stdout.log'),
        stderrFile: path.join(directory, 'engine.stderr.log') });
      const success = new RegExp(`^Processing file: Audio CD \\d+ - Track ${track.number}\\.\\.\\.done\\.$`);
      if (result.termination === 'none' && !success.test(result.stdout.trim())) result.error ??= 'Unexpected engine output; not a proven normal track';
      return result;
    },
    verify: async (track, directory, signal) => {
      const filename = String(track.number).padStart(2, '0') + '.flac';
      const result = await verifyFlac(config.tools, path.join(directory, filename), track.number, directory, signal);
      for (const name of await readdir(directory)) {
        const allowed = new Set([filename, filename + '.temp', 'engine.stdout.log', 'engine.stderr.log',
          `metadata-${track.number}.stdout.log`, `metadata-${track.number}.stderr.log`, `decode-${track.number}.stderr.log`]);
        if (!allowed.has(name)) result.errors.push('Unexpected output: ' + name);
        if (name === filename + '.temp' && (await stat(path.join(directory, name))).size !== 0)
          result.errors.push('Nonempty partial temp retained');
      }
      return result;
    },
  };
}
