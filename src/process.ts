import { spawn } from 'node:child_process';
import { openSync, closeSync, writeSync } from 'node:fs';
import type { ProcessResult, Termination } from './model.js';

export interface RunOptions {
  executable: string; args: readonly string[]; cwd?: string; timeoutMs: number; signal?: AbortSignal;
  stdoutFile?: string; stderrFile?: string; captureStdout?: boolean; onStdout?: (chunk: Buffer) => void;
  isolateConsole?: boolean;
}
const maxTextBytes = 8 * 1024 * 1024;
/** Direct executables only. No shell, name-wide kill, unref, cleanup or file deletion. */
export async function runProcess(options: RunOptions): Promise<ProcessResult> {
  if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs <= 0 || options.timeoutMs > 2_147_483_647)
    throw new Error('Invalid process deadline');
  if (options.signal?.aborted) return { code: null, signal: null,
    termination: options.signal.reason === 'deadline' ? 'deadline' : 'aborted', stdout: '', stderr: '', error: null };
  const fds: number[] = [];
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const outFd = options.stdoutFile ? openSync(options.stdoutFile, 'wx') : undefined;
    if (outFd !== undefined) fds.push(outFd);
    const errFd = options.stderrFile ? openSync(options.stderrFile, 'wx') : undefined;
    if (errFd !== undefined) fds.push(errFd);
    child = spawn(options.executable, [...options.args], {
      ...(options.cwd ? { cwd: options.cwd } : {}), shell: false, windowsHide: true,
      // A separate Windows console group prevents Ctrl+C reaching freaccmd's deleting handler.
      // We keep pipes and await close; this is NOT a background daemon.
      detached: process.platform === 'win32' && options.isolateConsole !== false, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const owned = child;
    return await new Promise<ProcessResult>(resolve => {
      let termination: Termination = 'none';
      let error: string | null = null;
      let exited = false;
      const out: Buffer[] = [], err: Buffer[] = [];
      let textBytes = 0;
      const stop = (reason: Termination): void => {
        if (exited || owned.exitCode !== null || owned.signalCode !== null) return;
        if (termination === 'none') termination = reason;
        try { owned.kill('SIGKILL'); } catch (e) { error ??= String(e); }
      };
      const abort = (): void => stop(options.signal?.reason === 'deadline' ? 'deadline' : 'aborted');
      const timer = setTimeout(() => stop('deadline'), options.timeoutMs);
      const finishTiming = (): void => { exited = true; clearTimeout(timer); options.signal?.removeEventListener('abort', abort); };
      owned.once('exit', finishTiming);
      owned.once('error', e => { error = e.message; if (termination === 'none') termination = 'error'; finishTiming(); });
      const receive = (chunk: Buffer, stdout: boolean): void => {
        try {
          const textual = !stdout || options.captureStdout !== false;
          if (textual) {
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
      owned.once('close', (code, signal) => {
        finishTiming();
        resolve({ code, signal, termination, error,
          stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
      });
      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
    });
  } finally { for (const fd of fds) closeSync(fd); }
}
