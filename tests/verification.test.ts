import { describe, expect, test } from 'vitest';
import { mkdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { assess } from '../src/assessment.js';
import { verifyFlac } from '../src/verification.js';
import { fixture, flacTools, normalProcess, temp, toc } from './helpers.js';

describe('independent real FLAC regression', () => {
  test.each([44100, 44094])('valid FLAC of %i frames is checked against independent TOC', async frames => {
    const root = await temp(), tools = await flacTools(), input = await fixture(frames, root);
    const logs = path.join(root, 'logs'); await mkdir(logs);
    const before = createHash('sha256').update(await readFile(input.file)).digest('hex');
    const audio = await verifyFlac(tools, input.file, 1, logs);
    expect(audio.decodeOk).toBe(true);
    expect(audio.md5Matches).toBe(true);
    expect(audio.declaredSamples).toBe(frames);
    expect(audio.decodedSamples).toBe(frames);
    const result = assess({ toc, runs: [{ track: 1, process: normalProcess, audio }],
      external: { status: 'matched', verificationOffsetSamples: 6, note: 'Mocked external match' },
      stopped: false, deadline: false, tocUnchanged: true, unexpectedFiles: false });
    expect(result.status).toBe(frames === 44100 ? 'validated' : 'failed');
    expect(result.publicationImplemented).toBe(false);
    if (frames === 44094) expect(result.issues.join(' ')).toContain('TOC-length');
    expect(createHash('sha256').update(await readFile(input.file)).digest('hex')).toBe(before);
  });
  test('damaged FLAC is rejected and kept', async () => {
    const root = await temp(), input = await fixture(44100, root), logs = path.join(root, 'logs'); await mkdir(logs);
    const broken = path.join(root, 'broken.flac');
    const bytes = await readFile(input.file);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(broken, bytes.subarray(0, Math.floor(bytes.length / 2)));
    const audio = await verifyFlac(await flacTools(), broken, 1, logs);
    expect(audio.decodeOk).toBe(false);
    expect((await readFile(broken)).length).toBe(Math.floor(bytes.length / 2));
  });
});
