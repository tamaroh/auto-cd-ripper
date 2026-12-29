import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { openSync, closeSync, writeSync } from 'node:fs';
import type { ProcessResult, Termination } from './model.js';

export interface RunOptions {
  executable: string; args: readonly string[]; cwd?: string; timeoutMs: number; signal?: AbortSignal;
  stdoutFile?: string; stderrFile?: string; captureStdout?: boolean; onStdout?: (chunk: Buffer) => void;
  isolateConsole?: boolean; beforeSpawn?: () => boolean;
  drainTimeoutMs?: number; killGraceMs?: number;
}
export type ProcessRunner = (options: RunOptions) => Promise<ProcessResult>;
export type Launcher = (file: string, args: string[], options: SpawnOptions) => ChildProcess;
const maxTextBytes = 8 * 1024 * 1024;
export const stoppedBeforeSpawn = (termination: Termination = 'not-started'): ProcessResult => ({
  code: null, signal: null, termination, stdout: '', stderr: '', error: null,
  pid: null, processState: 'not-started', drainComplete: true, safeToReleaseLock: true,
});
function bounded(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) throw new Error('Invalid ' + label);
  return value;
}
/** Execution, kill confirmation and pipe draining have separate bounded lifetimes. */
export async function runProcess(options: RunOptions, launch: Launcher = spawn): Promise<ProcessResult> {
  const timeout = bounded(options.timeoutMs, 'process deadline');
  const drainTimeout = bounded(options.drainTimeoutMs ?? 2000, 'pipe drain deadline');
  const killGrace = bounded(options.killGraceMs ?? 2000, 'kill confirmation deadline');
  if (options.signal?.aborted)
    return stoppedBeforeSpawn(options.signal.reason === 'deadline' ? 'deadline' : 'aborted');
  const fds: number[] = [];
  try {
    const outFd = options.stdoutFile ? openSync(options.stdoutFile, 'wx') : undefined;
    if (outFd !== undefined) fds.push(outFd);
    const errFd = options.stderrFile ? openSync(options.stderrFile, 'wx') : undefined;
    if (errFd !== undefined) fds.push(errFd);
    // No await between this last boundary-stop gate and the actual spawn.
    if (options.signal?.aborted)
      return stoppedBeforeSpawn(options.signal.reason === 'deadline' ? 'deadline' : 'aborted');
    if (options.beforeSpawn && !options.beforeSpawn()) return stoppedBeforeSpawn('not-started');
    const owned = launch(options.executable, [...options.args], {
      ...(options.cwd ? { cwd: options.cwd } : {}), shell: false, windowsHide: true,
      detached: process.platform === 'win32' && options.isolateConsole !== false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return await new Promise<ProcessResult>(resolve => {
      let termination: Termination = 'none', error: string | null = null, settled = false;
      let processState: ProcessResult['processState'] = owned.pid ? 'unknown' : 'not-started';
      let code: number | null = null, signal: string | null = null, textBytes = 0;
      const out: Buffer[] = [], err: Buffer[] = [];
      let executionTimer: ReturnType<typeof setTimeout> | undefined;
      let drainTimer: ReturnType<typeof setTimeout> | undefined;
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = (drainComplete: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(executionTimer); clearTimeout(drainTimer); clearTimeout(killTimer);
        options.signal?.removeEventListener('abort', abort);
        owned.stdout?.destroy(); owned.stderr?.destroy();
        // Unknown survival must not hang the control plane. Keep the lock and PID for recovery.
        if (processState === 'unknown') owned.unref();
        resolve({ code, signal, termination, error, pid: owned.pid ?? null, processState, drainComplete,
          safeToReleaseLock: processState !== 'unknown' && drainComplete,
          stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
      };
      const beginDrain = (): void => {
        if (drainTimer || settled) return;
        drainTimer = setTimeout(() => {
          if (termination === 'none') termination = 'drain-timeout';
          error ??= 'Inherited stdio did not close after the owned process ended';
          finish(false); // No attempt to kill another PID holding the pipe.
        }, drainTimeout);
      };
      const stop = (reason: Termination): void => {
        if (settled) return;
        if (termination === 'none') termination = reason;
        if (processState === 'exited' || processState === 'not-started') { finish(false); return; }
        if (!killTimer) {
          killTimer = setTimeout(() => {
            error ??= 'Owned process exit was not confirmed after stop; retain the device lock';
            finish(false);
          }, killGrace);
          try { if (!owned.kill('SIGKILL')) error ??= 'Kill was not acknowledged'; }
          catch (e) { error ??= String(e); }
        }
      };
      const abort = (): void => stop(options.signal?.reason === 'deadline' ? 'deadline' : 'aborted');
      executionTimer = setTimeout(() => stop('deadline'), timeout);
      owned.once('spawn', () => { if (!settled) processState = 'unknown'; });
      owned.once('exit', (exitCode, exitSignal) => {
        if (settled) return;
        processState = 'exited'; code = exitCode; signal = exitSignal;
        clearTimeout(executionTimer); clearTimeout(killTimer);
        // Keep abort handling while waiting for pipe EOF, independently bounded.
        beginDrain();
      });
      owned.on('error', e => {
        if (settled) return;
        error = e.message;
        if (termination === 'none') termination = 'error';
        if (!owned.pid) { processState = 'not-started'; clearTimeout(executionTimer); beginDrain(); }
        else stop('error');
      });
      const receive = (chunk: Buffer, stdout: boolean): void => {
        if (settled) return;
        try {
          if (!stdout || options.captureStdout !== false) {
            textBytes += chunk.length;
            if (textBytes > maxTextBytes) { stop('output-limit'); return; }
            (stdout ? out : err).push(chunk);
          }
          const fd = stdout ? outFd : errFd;
          if (fd !== undefined) writeSync(fd, chunk);
          if (stdout) options.onStdout?.(chunk);
        } catch (e) { error = String(e); stop('error'); }
      };
      owned.stdout?.on('data', (chunk: Buffer) => receive(chunk, true));
      owned.stderr?.on('data', (chunk: Buffer) => receive(chunk, false));
      owned.stdout?.on('error', (e: Error) => { if (!settled) { error = e.message; stop('error'); } });
      owned.stderr?.on('error', (e: Error) => { if (!settled) { error = e.message; stop('error'); } });
      owned.once('close', (exitCode, exitSignal) => {
        if (settled) return;
        code = exitCode; signal = exitSignal;
        // close without exit is only treated as safe when spawn itself failed.
        if (!owned.pid) processState = 'not-started';
        finish(true);
      });
      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
    });
  } finally { for (const fd of fds) closeSync(fd); }
}
