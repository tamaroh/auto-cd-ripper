import type { Toc } from '../src/model.js';
import { AR_PCM, ArV2Accumulator } from '../src/ar-v2.js';
import type { ArCalculation } from '../src/ar-v2.js';

export function inventedToc(count = 3, sectors = 12): Toc {
  return { firstTrack: 1, lastTrack: count, leadout: 150 + count * sectors,
    tracks: Array.from({ length: count }, (_, i) => ({ number: i + 1, offsetSectors: 150 + i * sectors,
      lengthSectors: sectors, expectedSamples: sectors * 588 })) };
}
export function syntheticCalculation(offset = 6, words = [0xffffffff, 0x12345678, 0x80000000]) {
  const toc = inventedToc(words.length), pcm = words.map(word => {
    const b = Buffer.alloc(12 * 588 * 4); for (let i = 0; i < b.length; i += 4) b.writeUInt32LE(word, i); return b;
  }), originalPCM=pcm.map(p=>Buffer.from(p));
  const sink = new ArV2Accumulator(toc, offset, AR_PCM);
  for (let i = 0; i < pcm.length; i++) { sink.write(i + 1, pcm[i]!); sink.endTrack(i + 1); }
  return { calculation: sink.finish(), pcm, originalPCM, toc };
}
/** Invented packed DB bytes, never captured from a real disc/server. */
export function packedRecord(c: ArCalculation, crcs=c.checksums.map(t=>t.v2), confidence=17): Buffer {
  const id=c.plan.identity, b=Buffer.alloc(13+9*id.trackCount);
  b[0]=id.trackCount;b.writeUInt32LE(id.id1,1);b.writeUInt32LE(id.id2,5);b.writeUInt32LE(id.freedb,9);
  for(let i=0;i<id.trackCount;i++) {const p=13+9*i;b[p]=confidence;b.writeUInt32LE(crcs[i]!,p+1);b.writeUInt32LE(0x12340000+i,p+5);}
  return b;
}
