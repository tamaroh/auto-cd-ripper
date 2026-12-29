import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProcess, type ProcessRunner } from './process.js';
import type { Device } from './model.js';
const script = fileURLToPath(new URL('../scripts/Read-WindowsState.ps1', import.meta.url));
export async function readWindowsState(executable: string, mode: 'Devices' | 'Volume', signal?: AbortSignal, root?: string,
  runner: ProcessRunner = runProcess): Promise<unknown> {
  if (process.platform !== 'win32') throw new Error('Device operations require native Windows');
  // Legacy Windows PowerShell loses redirected output in a detached console.
  // These bounded read-only queries run outside the audio engine's console group.
  const result = await runner({ executable, timeoutMs: 35_000, isolateConsole: false,
    args: ['-NoProfile', '-NonInteractive', '-File', path.resolve(script), '-Mode', mode, ...(root ? ['-Path', root] : [])],
    ...(signal ? { signal } : {}) });
  if (result.code !== 0 || result.termination !== 'none' || result.error || !result.safeToReleaseLock) throw new Error(`Windows query failed: ${result.stderr || result.error}`);
  const text = result.stdout.replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('Windows query returned no JSON; identity/volume was not proved');
  return JSON.parse(text) as unknown;
}
export function parseDevices(input: unknown): Device[] {
  if (!Array.isArray(input)) throw new Error('Expected Windows device array');
  return input.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid device record');
    const d = entry as Record<string, unknown>;
    if (typeof d.pnpDeviceId !== 'string' || typeof d.name !== 'string' || typeof d.drive !== 'string' || typeof d.mediaLoaded !== 'boolean')
      throw new Error('Incomplete optical device identity');
    return { pnpDeviceId: d.pnpDeviceId, name: d.name, drive: d.drive, mediaLoaded: d.mediaLoaded };
  });
}
