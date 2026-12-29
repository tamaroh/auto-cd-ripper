import { describe, expect, test } from 'vitest';
import { vi } from 'vitest';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { runProcess, type Launcher } from '../src/process.js';
import { JobStore, acquireLock, finalizeLease } from '../src/staging.js';
import { temp } from './helpers.js';

describe('direct process lifecycle', () => {
  test('the last synchronous boundary gate prevents actual spawn', async () => {
    const launch = vi.fn<Launcher>();
    const result = await runProcess({ executable: 'never-run', args: [], timeoutMs: 500, beforeSpawn: () => false }, launch);
    expect(launch).not.toHaveBeenCalled(); expect(result.processState).toBe('not-started');
    expect(result.termination).toBe('not-started'); expect(result.safeToReleaseLock).toBe(true);
  });
  test('pipe read errors are handled as bounded failures, not uncaught events', async () => {
    const launch: Launcher = (file, args, options) => {
      const owned = spawn(file, args, options);
      setTimeout(() => owned.stdout?.emit('error', new Error('Synthetic pipe error')), 50);
      return owned;
    };
    const result = await runProcess({ executable: process.execPath, args: ['-e', 'setTimeout(()=>{},5000)'], timeoutMs: 1000 }, launch);
    expect(result.termination).toBe('error'); expect(result.error).toBe('Synthetic pipe error');
    expect(result.processState).toBe('exited');
  });
  test('literal arguments do not become shell syntax; raw logs retained', async () => {
    const root = await temp(), literal = 'space & $(echo secret) ; "quoted" 日本語';
    const result = await runProcess({ executable: process.execPath,
      args: ['-e', 'process.stdout.write(process.argv[1]);process.stderr.write("diagnostic")', '--', literal],
      timeoutMs: 5000, stdoutFile: path.join(root, 'stdout.log'), stderrFile: path.join(root, 'stderr.log') });
    expect(result.code).toBe(0); expect(result.stdout).toBe(literal); expect(result.stderr).toBe('diagnostic');
    expect(await readFile(path.join(root, 'stdout.log'), 'utf8')).toBe(literal);
  });
  test('deadline stops only the owned child while another child completes', async () => {
    const slow = runProcess({ executable: process.execPath, args: ['-e', 'setTimeout(()=>{},10000)'], timeoutMs: 250 });
    const peer = runProcess({ executable: process.execPath, args: ['-e', 'setTimeout(()=>process.stdout.write("peer survived"),500)'], timeoutMs: 5000 });
    const [a, b] = await Promise.all([slow, peer]);
    expect(a.termination).toBe('deadline'); expect(b.code).toBe(0); expect(b.stdout).toBe('peer survived');
  });
  test('normal exit clears its timer before a later child starts', async () => {
    const first = await runProcess({ executable: process.execPath, args: ['-e', 'process.stdout.write("done")'], timeoutMs: 500 });
    expect(first.termination).toBe('none');
    const second = await runProcess({ executable: process.execPath, args: ['-e', 'setTimeout(()=>process.stdout.write("later"),650)'], timeoutMs: 3000 });
    expect(second.code).toBe(0); expect(second.termination).toBe('none');
  });
  test('abort is distinct from timeout; pre-aborted request does not spawn', async () => {
    const controller = new AbortController(); controller.abort('cancel');
    const skipped = await runProcess({ executable: 'never-invoked', args: [], timeoutMs: 2000, signal: controller.signal });
    expect(skipped.termination).toBe('aborted'); expect(skipped.error).toBeNull();
    const active = new AbortController();
    const promise = runProcess({ executable: process.execPath, args: ['-e', 'setTimeout(()=>{},10000)'], timeoutMs: 5000, signal: active.signal });
    setTimeout(() => active.abort('cancel'), 150);
    expect((await promise).termination).toBe('aborted');
  });
  test('spawn failure and nonzero exit are observable', async () => {
    expect((await runProcess({ executable: path.resolve('missing-tool.exe'), args: [], timeoutMs: 2000 })).error).not.toBeNull();
    expect((await runProcess({ executable: process.execPath, args: ['-e', 'process.exit(7)'], timeoutMs: 3000 })).code).toBe(7);
  });
  test('deadline retains an actually written partial file and an existing completed sibling', async () => {
    const root = await temp(), complete = path.join(root, 'complete.bin'), partial = path.join(root, 'partial.bin');
    await writeFile(complete, 'original completed bytes');
    const result = await runProcess({ executable: process.execPath,
      args: ['-e', 'require("node:fs").writeFileSync(process.argv[1],Buffer.alloc(65536,17));process.stdout.write("partial written");setTimeout(()=>{},10000)', '--', partial],
      timeoutMs: 500, stdoutFile: path.join(root, 'retained.stdout.log') });
    expect(result.termination).toBe('deadline');
    expect((await readFile(partial)).length).toBe(65536);
    expect(await readFile(complete, 'utf8')).toBe('original completed bytes');
    expect(await readFile(path.join(root, 'retained.stdout.log'), 'utf8')).toBe('partial written');
  });
  test('inherited pipe holder cannot keep close pending beyond the drain deadline', async () => {
    const root = await temp(), marker = path.join(root, 'descendant-finished.txt');
    const job = await JobStore.create(root), lease = await acquireLock(root, 'PIPE-TEST');
    const descendant = 'setTimeout(()=>require("node:fs").writeFileSync(process.argv[1],"self finished"),900)';
    const parent = 'const p=require("node:child_process").spawn(process.execPath,["-e",process.argv[1],"--",process.argv[2]],{stdio:["ignore",1,2],detached:true,windowsHide:true});process.stdout.write(JSON.stringify({descendant:p.pid}));process.exit(0)';
    const started = Date.now();
    const result = await job.run({ executable: process.execPath, args: ['-e', parent, '--', descendant, marker],
      timeoutMs: 3000, drainTimeoutMs: 100 });
    expect(Date.now() - started).toBeLessThan(1500);
    expect(result.code).toBe(0); expect(result.processState).toBe('exited');
    expect(result.termination).toBe('drain-timeout'); expect(result.drainComplete).toBe(false);
    expect(result.safeToReleaseLock).toBe(false);
    const pid = (JSON.parse(result.stdout) as { descendant: number }).descendant;
    expect(() => process.kill(pid, 0)).not.toThrow(); // Existence query only; the other PID is not stopped.
    await finalizeLease(lease, job);
    await expect(acquireLock(root, 'PIPE-TEST')).rejects.toThrow();
    await expect(job.run({ executable: 'never-run', args: [], timeoutMs: 100 })).rejects.toThrow('uncertain');
    await vi.waitFor(async () => expect(await readFile(marker, 'utf8')).toBe('self finished'), { timeout: 3000, interval: 50 });
    expect(await readFile(path.join(job.directory, 'recovery-required.json'), 'utf8')).toContain('lockRetained');
  });
  test('whole-job abort still applies after root exit while an inherited pipe is open', async () => {
    const root = await temp(), marker = path.join(root, 'pipe-owner-self-finished.txt');
    const controller = new AbortController();
    const launch: Launcher = (file, args, options) => {
      const owned = spawn(file, args, options);
      owned.once('exit', () => setTimeout(() => controller.abort('deadline'), 20));
      return owned;
    };
    const descendant = 'setTimeout(()=>require("node:fs").writeFileSync(process.argv[1],"self finished"),900)';
    const parent = 'const p=require("node:child_process").spawn(process.execPath,["-e",process.argv[1],"--",process.argv[2]],{stdio:["ignore",1,2],detached:true,windowsHide:true});process.exit(0)';
    const result = await runProcess({ executable: process.execPath, args: ['-e', parent, '--', descendant, marker],
      timeoutMs: 3000, drainTimeoutMs: 2000, signal: controller.signal }, launch);
    expect(result.code).toBe(0); expect(result.processState).toBe('exited');
    expect(result.termination).toBe('deadline'); expect(result.drainComplete).toBe(false);
    expect(result.safeToReleaseLock).toBe(false);
    await vi.waitFor(async () => expect(await readFile(marker, 'utf8')).toBe('self finished'), { timeout: 3000, interval: 50 });
  });
  test.each(['false', 'throw'] as const)('kill returning %s leaves an uncertain process and retains its lock', async mode => {
    const root = await temp(), marker = path.join(root, 'owned-self-finished.txt');
    const launch: Launcher = (file, args, options) => {
      const owned = spawn(file, args, options);
      if (mode === 'false') vi.spyOn(owned, 'kill').mockReturnValue(false);
      else vi.spyOn(owned, 'kill').mockImplementation(() => { throw new Error('Simulated kill denial'); });
      return owned;
    };
    const job = await JobStore.create(root, options => runProcess(options, launch)), lease = await acquireLock(root, 'KILL-TEST');
    const started = Date.now();
    const result = await job.run({ executable: process.execPath,
      args: ['-e', 'setTimeout(()=>require("node:fs").writeFileSync(process.argv[1],"self finished"),900)', '--', marker],
      timeoutMs: 100, killGraceMs: 100 });
    expect(Date.now() - started).toBeLessThan(1500);
    expect(result.termination).toBe('deadline'); expect(result.processState).toBe('unknown');
    expect(result.safeToReleaseLock).toBe(false); expect(result.error).not.toBeNull();
    await finalizeLease(lease, job);
    await expect(acquireLock(root, 'KILL-TEST')).rejects.toThrow();
    await vi.waitFor(async () => expect(await readFile(marker, 'utf8')).toBe('self finished'), { timeout: 3000, interval: 50 });
    // Even after it self-exits, only an explicit recovery may remove the retained lock.
    await expect(acquireLock(root, 'KILL-TEST')).rejects.toThrow();
  });
});
