import type { Toc } from './model.js';

export function parseToc(text: string): Toc {
  const number = (pattern: RegExp): number => {
    const value = pattern.exec(text)?.[1];
    if (!value) throw new Error('Missing independent TOC field');
    return Number(value);
  };
  const firstTrack = number(/^First track\s*:\s*(\d+)\s*$/m);
  const lastTrack = number(/^Last track\s*:\s*(\d+)\s*$/m);
  const leadout = number(/^Length\s*:\s*(\d+)\s+sectors/m);
  const tracks = [...text.matchAll(/^Track\s+(\d+)\s*:\s+(\d+)\s+(\d+)\s+\(/gm)].map(m => ({
    number: Number(m[1]), offsetSectors: Number(m[2]), lengthSectors: Number(m[3]), expectedSamples: Number(m[3]) * 588,
  }));
  if (firstTrack !== 1 || lastTrack < 1 || lastTrack > 99 || tracks.length !== lastTrack)
    throw new Error('Unsupported, non-audio or incomplete independent TOC');
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i]!;
    const next = tracks[i + 1]?.offsetSectors ?? leadout;
    if (track.number !== i + 1 || !Number.isSafeInteger(track.expectedSamples) ||
        track.offsetSectors < 150 || track.lengthSectors <= 0 || next - track.offsetSectors !== track.lengthSectors)
      throw new Error('Inconsistent independent TOC boundaries');
  }
  return { firstTrack, lastTrack, leadout, tracks };
}
export function sameToc(a: Toc, b: Toc): boolean { return JSON.stringify(a) === JSON.stringify(b); }
