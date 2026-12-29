import type { Toc } from './model.js';

export const AR_MAX_BYTES = 256 * 1024;
export const AR_MAX_RECORDS = 256;
export interface ArIdentity { trackCount: number; id1: number; id2: number; freedb: number }
export interface ArRange { track: number; start: number; end: number; trackStart: number; firstWeight: number }
export interface ArPlan {
  toc: Toc; identity: ArIdentity; verificationOffsetSamples: number;
  totalFrames: number; ranges: readonly ArRange[];
}
const digits = (n: number): number => String(n).split('').reduce((sum, x) => sum + Number(x), 0);
export const hex32 = (n: number): string => n.toString(16).padStart(8, '0');

/** All-audio INDEX 01 at sector 150 only; no HTOA, mixed mode or invented gaps. */
export function planArV2(input: Toc, offset: number): ArPlan {
  if (!Number.isSafeInteger(offset) || offset < -2939 || offset > 2940) throw new Error('Unsupported verification offset');
  const toc = structuredClone(input);
  if (toc.firstTrack !== 1 || toc.lastTrack < 1 || toc.lastTrack > 99 || toc.tracks.length !== toc.lastTrack ||
      !Number.isSafeInteger(toc.leadout) || toc.leadout > 450150 || toc.tracks[0]?.offsetSectors !== 150)
    throw new Error('Unsupported AR TOC');
  for (let i = 0; i < toc.tracks.length; i++) {
    const t = toc.tracks[i]!, next = toc.tracks[i + 1]?.offsetSectors ?? toc.leadout;
    if (t.number !== i + 1 || !Number.isSafeInteger(t.offsetSectors) || !Number.isSafeInteger(t.lengthSectors) ||
        t.lengthSectors <= 0 || next - t.offsetSectors !== t.lengthSectors || t.expectedSamples !== t.lengthSectors * 588)
      throw new Error('Inconsistent AR TOC');
  }
  const offsets = [...toc.tracks.map(t => t.offsetSectors - 150), toc.leadout - 150];
  const identity = { trackCount: toc.tracks.length,
    id1: offsets.reduce((n, x) => (n + x) >>> 0, 0),
    id2: offsets.reduce((n, x, i) => (n + Math.max(x, 1) * (i + 1)) >>> 0, 0),
    freedb: ((toc.tracks.reduce((n, t) => n + digits(Math.floor(t.offsetSectors / 75)), 0) % 255) * 0x1000000 +
      (Math.floor(toc.leadout / 75) - 2) * 256 + toc.tracks.length) >>> 0 };
  const totalFrames = (toc.leadout - 150) * 588;
  let trackStart = 0;
  const ranges = toc.tracks.map((t, i) => {
    const skip = i === 0 ? 2939 : 0, trim = i === toc.tracks.length - 1 ? 2940 : 0;
    const range = { track: t.number, start: trackStart + skip + offset,
      end: trackStart + t.expectedSamples - trim + offset, trackStart, firstWeight: skip + 1 };
    trackStart += t.expectedSamples;
    if (range.start < 0 || range.end > totalFrames || range.end <= range.start)
      throw new Error('Required PCM range unavailable; padding is forbidden');
    return Object.freeze(range);
  });
  for (const t of toc.tracks) Object.freeze(t);
  Object.freeze(toc.tracks); Object.freeze(toc);
  return Object.freeze({ toc, identity: Object.freeze(identity), verificationOffsetSamples: offset,
    totalFrames, ranges: Object.freeze(ranges) });
}

export interface ArRequest {
  method: 'GET'; url: string; redirect: 'error'; credentials: 'omit';
  headers: Readonly<Record<string, string>>; maxBytes: number;
}
/** Request description only. There is deliberately no live HTTP implementation. */
export function describeArRequest(plan: ArPlan): ArRequest {
  const { identity: id } = planArV2(plan.toc, plan.verificationOffsetSamples), a = hex32(id.id1);
  const filename = `dBAR-${String(id.trackCount).padStart(3, '0')}-${a}-${hex32(id.id2)}-${hex32(id.freedb)}.bin`;
  return Object.freeze({ method: 'GET', url: `https://www.accuraterip.com/accuraterip/${a[7]}/${a[6]}/${a[5]}/${filename}`,
    redirect: 'error', credentials: 'omit', maxBytes: AR_MAX_BYTES,
    headers: Object.freeze({ 'User-Agent': 'auto-cd-ripper/0.1 (verification only)',
      Accept: 'application/octet-stream', 'Accept-Encoding': 'identity' }) });
}
