import { expect, test } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runProcess } from '../src/process.js';
import { readConfig } from '../src/config.js';
import { parseToc } from '../src/toc.js';
import { selectEnginePath } from '../src/native.js';
import { assertPlainLocalPath, JobStore } from '../src/staging.js';
import { config, fixture, flacTools, temp, tocText } from './helpers.js';

test('user CLI help performs no hardware/external access', async () => {
  const r = await runProcess({ executable: process.execPath, args: [path.resolve('dist/cli.js'), '--help'], timeoutMs: 5000 });
  expect(r.code).toBe(0); expect(r.stdout).toContain('validate --config'); expect(r.stdout).toContain('No online verifier');
  expect(r.stdout).toContain('rip: first Ctrl+C finishes the current track');
  expect(r.stdout).toContain('offline-ar: first Ctrl+C cancels');
  expect(r.stdout).toContain('External DB verification is deferred');
});
test.each([44100, 44094])('built CLI validates real synthetic %i-frame FLAC without optical access', async frames => {
  const root = await temp(), input = await fixture(frames, root), tools = await flacTools();
  const audioOnly = path.join(root, 'audio-only'); await mkdir(audioOnly);
  const { copyFile } = await import('node:fs/promises'); await copyFile(input.file, path.join(audioOnly, '01.flac'));
  const cfg = config(path.join(root, 'staging'));
  const cfgPath = path.join(root, 'config with spaces.json'), tocPath = path.join(root, 'toc.txt');
  await writeFile(cfgPath, JSON.stringify({ ...cfg, tools: { ...cfg.tools, ...tools }, expectedTocText: tocText }));
  await writeFile(tocPath, tocText);
  const r = await runProcess({ executable: process.execPath, args: [path.resolve('dist/cli.js'), 'validate', '--config', cfgPath,
    '--toc', tocPath, '--audio-dir', audioOnly], timeoutMs: 30_000 });
  expect(r.code, r.stderr).toBe(frames === 44100 ? 2 : 1);
  const directory = JSON.parse(r.stdout.split(/\r?\n/)[0]!).jobDirectory as string;
  const result = JSON.parse(await readFile(path.join(directory, 'result.json'), 'utf8'));
  expect(result.status).toBe(frames === 44100 ? 'review-required' : 'failed');
  expect(result.external.status).toBe('not-run');
  expect(result.publicationImplemented).toBe(false);
});
test('TOC, mapping, path and configuration failures are explicit', async () => {
  expect(() => parseToc(tocText.replace('150 75', '150 74'))).toThrow();
  expect(() => parseToc('Error: no actual audio tracks')).toThrow();
  expect(selectEnginePath('0 1:0:0 Dell DVD+/-RW DW316', 'Dell DVD+/-RW DW316')).toBe('1:0:0');
  expect(() => selectEnginePath('0 1:0:0 NAME\n1 2:0:0 NAME', 'NAME')).toThrow();
  await expect(assertPlainLocalPath('relative')).rejects.toThrow();
  await expect(assertPlainLocalPath('\\\\server\\music')).rejects.toThrow();
  const root = await temp(), cfgPath = path.join(root, 'bad.json');
  await writeFile(cfgPath, JSON.stringify({ stagingRoot: root, device: {}, tools: {}, expectedTocText: tocText }));
  await expect(readConfig(cfgPath)).rejects.toThrow();
  const job = await JobStore.create(root); await job.trackDirectory(1);
  await expect(job.trackDirectory(1)).rejects.toThrow();
});
