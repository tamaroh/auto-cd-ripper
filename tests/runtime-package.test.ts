import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import { copyPinnedRuntime, verifyRuntimeCopy, loadRuntimeManifest, type RuntimeManifest } from '../src/runtime-package.js';
import { temp } from './helpers.js';

async function sourceFixture() {
  const root = await temp(), source = path.join(root, 'source'), destination = path.join(root, 'copy');
  await mkdir(path.join(source, 'codecs'), { recursive: true });
  const entries = [{ path: 'freaccmd.exe', data: 'SYNTHETIC NOT EXECUTABLE' }, { path: 'codecs/FLAC.dll', data: 'SYNTHETIC NOT DLL' }];
  for (const e of entries) await writeFile(path.join(source, e.path), e.data);
  await writeFile(path.join(source, 'private-note.txt'), 'PRIVATE MUST NOT BE COPIED');
  await writeFile(path.join(source, 'freac.xml'), 'USER SETTINGS MUST NOT BE COPIED');
  const manifest: RuntimeManifest = { version: 1, sourceUrl: 'synthetic-test-only', archiveSHA256: 'test',
    files: entries.map(e => ({ path: e.path, bytes: Buffer.byteLength(e.data), sha256: createHash('sha256').update(e.data).digest('hex') })) };
  return { root, source, destination, manifest };
}
test('allowlist copies only declared bytes, not private files or user settings', async () => {
  const s = await sourceFixture(); await copyPinnedRuntime(s.source, s.destination, '<test-profile/>', s.manifest);
  await verifyRuntimeCopy(s.destination, '<test-profile/>', s.manifest);
  expect(await readFile(path.join(s.destination, 'freac.xml'), 'utf8')).toBe('<test-profile/>');
  await expect(access(path.join(s.destination, 'private-note.txt'))).rejects.toThrow();
  expect(await readFile(path.join(s.source, 'freac.xml'), 'utf8')).toBe('USER SETTINGS MUST NOT BE COPIED');
});
test.each(['exe', 'dll'])('changed source %s is rejected before it can be used', async kind => {
  const s = await sourceFixture(); const file = kind === 'exe' ? 'freaccmd.exe' : 'codecs/FLAC.dll';
  const original = await readFile(path.join(s.source, file)); original[0] = original[0]! ^ 1;
  await writeFile(path.join(s.source, file), original);
  await expect(copyPinnedRuntime(s.source, s.destination, '<test-profile/>', s.manifest)).rejects.toThrow('integrity mismatch');
});
test.each(['exe', 'dll', 'extra', 'profile'])('changed destination %s is rejected on pre-execution recheck', async kind => {
  const s = await sourceFixture(); await copyPinnedRuntime(s.source, s.destination, '<test-profile/>', s.manifest);
  const file = kind === 'exe' ? 'freaccmd.exe' : kind === 'dll' ? 'codecs/FLAC.dll' : kind === 'extra' ? 'unlisted.dll' : 'freac.xml';
  await writeFile(path.join(s.destination, file), 'changed');
  await expect(verifyRuntimeCopy(s.destination, '<test-profile/>', s.manifest)).rejects.toThrow();
});
test.each(['escape', 'duplicate'])('unsafe %s manifest is rejected without a recursive source copy', async kind => {
  const s = await sourceFixture();
  if (kind === 'escape') s.manifest.files[0]!.path = '../private-note.txt';
  else s.manifest.files.push({ ...s.manifest.files[0]!, path: 'FREACCMD.EXE' });
  await expect(copyPinnedRuntime(s.source, s.destination, '<test-profile/>', s.manifest)).rejects.toThrow('manifest entry');
  await expect(access(s.destination)).rejects.toThrow();
});
test('production manifest identifies the 21-file subset and the explicit identical Ogg alias', async () => {
  const manifest = await loadRuntimeManifest();
  expect(manifest.files).toHaveLength(21);
  expect(manifest.files.some(f => /\.(flac|wav|mp3|jpg|png)$/i.test(f.path))).toBe(false);
  expect(manifest.files.some(f => f.path === 'freac.exe')).toBe(false);
  expect(manifest.files.some(f => f.path === 'codecs/FLAC.dll')).toBe(true);
  const alias = manifest.files.find(f => f.path === 'Ogg.dll')!;
  expect(alias.sourcePath).toBe('codecs/Ogg.dll');
  expect(alias.sha256).toBe(manifest.files.find(f => f.path === 'codecs/Ogg.dll')!.sha256);
});
test('only the fixed Ogg source alias is allowed and both copies verify against identical bytes', async () => {
  const s = await sourceFixture(), data = 'SYNTHETIC OGG DLL';
  await writeFile(path.join(s.source, 'codecs/Ogg.dll'), data);
  const entry = { path: 'codecs/Ogg.dll', bytes: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex') };
  s.manifest.files.push(entry, { ...entry, path: 'Ogg.dll', sourcePath: 'codecs/Ogg.dll' });
  await copyPinnedRuntime(s.source, s.destination, '<test-profile/>', s.manifest);
  expect(await readFile(path.join(s.destination, 'Ogg.dll'))).toEqual(await readFile(path.join(s.destination, 'codecs/Ogg.dll')));
  const bad = await sourceFixture(); bad.manifest.files[0]!.sourcePath = '../private-note.txt';
  await expect(copyPinnedRuntime(bad.source, bad.destination, '<test-profile/>', bad.manifest)).rejects.toThrow('source alias');
});
