import { planArV2, type ArPlan } from './ar-plan.js';
import type { Toc } from './model.js';

export interface ArCalculation {
  plan: ArPlan; totalFrames: number; checksums: readonly { track: number; v2: number }[];
}
export interface PcmFormat { sampleRate: number; bits: number; channels: number; endian: 'little'; signed: true }
export const AR_PCM: PcmFormat = Object.freeze({ sampleRate: 44100, bits: 16, channels: 2, endian: 'little', signed: true });
const mask = 0xffffffffn;

/** Numeric sink only: never emits/stores PCM or fabricates missing samples. */
export class ArV2Accumulator {
  readonly plan: ArPlan;
  private position = 0;
  private currentTrack = 0;
  private trackBytes = 0;
  private tail = Buffer.alloc(0);
  private sums: bigint[];
  private activeRange = 0;
  private closed = false;
  constructor(toc: Toc, offset: number, format: PcmFormat, private readonly signal?: AbortSignal) {
    if (format.sampleRate !== 44100 || format.bits !== 16 || format.channels !== 2 || format.endian !== 'little' || format.signed !== true)
      throw new Error('AR requires signed little-endian 44.1kHz/16-bit/stereo PCM');
    this.plan = planArV2(toc, offset);
    this.sums = this.plan.ranges.map(() => 0n);
  }
  private guard(): void {
    if (this.closed || this.signal?.aborted) { this.closed = true; throw new Error('PCM calculation closed or aborted'); }
  }
  write(track: number, chunk: Uint8Array): void {
    this.guard();
    try {
      const expected = this.plan.toc.tracks[this.currentTrack];
      if (!expected || track !== expected.number || chunk.byteLength > 1024 * 1024 ||
          this.trackBytes + chunk.byteLength > expected.expectedSamples * 4) throw new Error('PCM track/order/size boundary');
      this.trackBytes += chunk.byteLength;
      // Only retain a partial stereo frame between chunks; never buffer an album.
      const input = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      const bytes = this.tail.length ? Buffer.concat([this.tail, input]) : input;
      const complete = bytes.length - bytes.length % 4;
      for (let i = 0; i < complete; i += 4, this.position++) {
        while (this.plan.ranges[this.activeRange] && this.position >= this.plan.ranges[this.activeRange]!.end) this.activeRange++;
        const range = this.plan.ranges[this.activeRange];
        if (!range || this.position < range.start) continue;
        const weight = range.firstWeight + this.position - range.start;
        const product = BigInt(bytes.readUInt32LE(i)) * BigInt(weight);
        this.sums[this.activeRange] = (this.sums[this.activeRange]! + (product & mask) + (product >> 32n)) & mask;
      }
      this.tail = Buffer.from(bytes.subarray(complete));
    } catch (e) { this.closed = true; throw e; }
  }
  endTrack(track: number): void {
    this.guard();
    const expected = this.plan.toc.tracks[this.currentTrack];
    if (!expected || track !== expected.number || this.trackBytes !== expected.expectedSamples * 4 || this.tail.length) {
      this.closed = true; throw new Error('Incomplete/misaligned PCM track');
    }
    this.currentTrack++; this.trackBytes = 0;
  }
  finish(): ArCalculation {
    this.guard(); this.closed = true;
    if (this.currentTrack !== this.plan.toc.tracks.length || this.position !== this.plan.totalFrames || this.trackBytes || this.tail.length)
      throw new Error('Not all PCM tracks completed');
    return Object.freeze({ plan: this.plan, totalFrames: this.position,
      checksums: Object.freeze(this.plan.ranges.map((r, i) => Object.freeze({ track: r.track, v2: Number(this.sums[i]!) }))) });
  }
}
