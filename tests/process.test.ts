import { describe, expect, test } from 'vitest';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { runProcess } from '../src/process.js';
import { temp } from './helpers.js';

describe('direct process lifecycle', () => {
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
});
