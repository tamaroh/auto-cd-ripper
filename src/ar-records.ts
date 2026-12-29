import { AR_MAX_BYTES, AR_MAX_RECORDS, planArV2, type ArIdentity } from './ar-plan.js';
import type { ArCalculation } from './ar-v2.js';

export interface ArTrackRecord { track: number; confidence: number; crc: number; offsetFindCRC: number }
export interface ArRecord { identity: ArIdentity; tracks: ArTrackRecord[] }
export type ArStatus = 'all-tracks-matched' | 'partial-match' | 'no-match' | 'ambiguous' | 'not-found' | 'unavailable';
export interface ArReport {
  status: ArStatus; calculationVersion: 2; verificationOffsetSamples: number; note: string;
  candidates: { record: number; tracks: (ArTrackRecord & { localV2: number; matches: boolean })[] }[];
}
/** Packed records contain a shared CRC field, not a v1/v2 discriminator. */
export function parseArRecords(bytes: Uint8Array, expected: ArIdentity): ArRecord[] {
  if (!Number.isInteger(expected.trackCount) || expected.trackCount < 1 || expected.trackCount > 99 ||
      [expected.id1, expected.id2, expected.freedb].some(x => !Number.isInteger(x) || x < 0 || x > 0xffffffff))
    throw new Error('Invalid expected AR identity');
  if (!bytes.length || bytes.length > AR_MAX_BYTES) throw new Error('Empty/oversized AR response');
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), stride = 13 + 9 * expected.trackCount;
  if (buffer.length % stride || buffer.length / stride > AR_MAX_RECORDS) throw new Error('Truncated/too many AR records');
  const records: ArRecord[] = [];
  for (let start = 0; start < buffer.length; start += stride) {
    const identity = { trackCount: buffer[start]!, id1: buffer.readUInt32LE(start + 1),
      id2: buffer.readUInt32LE(start + 5), freedb: buffer.readUInt32LE(start + 9) };
    if (identity.trackCount !== expected.trackCount || identity.id1 !== expected.id1 || identity.id2 !== expected.id2 || identity.freedb !== expected.freedb)
      throw new Error('AR identity/count mismatch');
    const tracks = Array.from({ length: identity.trackCount }, (_, i) => {
      const p = start + 13 + 9 * i;
      if (buffer[p]! > 200) throw new Error('Unrecognized AR confidence (published saturation is 200)');
      return { track: i + 1, confidence: buffer[p]!, crc: buffer.readUInt32LE(p + 1), offsetFindCRC: buffer.readUInt32LE(p + 5) };
    });
    records.push({ identity, tracks });
  }
  return records;
}
export function validateArCalculation(calculation: ArCalculation): void {
  const plan = planArV2(calculation.plan.toc, calculation.plan.verificationOffsetSamples);
  if (calculation.totalFrames !== plan.totalFrames || calculation.checksums.length !== plan.identity.trackCount ||
      calculation.checksums.some((x, i) => x.track !== i + 1 || !Number.isInteger(x.v2) || x.v2 < 0 || x.v2 > 0xffffffff))
    throw new Error('Incomplete/invalid local AR calculation');
}
export function compareArV2(calculation: ArCalculation, bytes: Uint8Array): ArReport {
  validateArCalculation(calculation);
  const plan = planArV2(calculation.plan.toc, calculation.plan.verificationOffsetSamples);
  const records = parseArRecords(bytes, plan.identity);
  const candidates = records.map((r, record) => ({ record, tracks: r.tracks.map((t, i) => ({ ...t,
    localV2: calculation.checksums[i]!.v2, matches: t.confidence > 0 && t.crc !== 0 && t.crc === calculation.checksums[i]!.v2 })) }));
  const full = candidates.filter(c => c.tracks.every(t => t.matches));
  return { status: full.length > 1 ? 'ambiguous' : full.length === 1 ? 'all-tracks-matched'
    : candidates.some(c => c.tracks.some(t => t.matches)) ? 'partial-match' : 'no-match',
    calculationVersion: 2, verificationOffsetSamples: plan.verificationOffsetSamples, candidates,
    note: 'Local v2 formula compared with shared database CRC field; no DB version flag. Not aggregate approval; CTDB not-run, disc edges unproven.' };
}
