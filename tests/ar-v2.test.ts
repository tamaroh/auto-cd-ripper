import { expect, test } from 'vitest';
import { planArV2, describeArRequest } from '../src/ar-plan.js';
import { AR_PCM, ArV2Accumulator } from '../src/ar-v2.js';
import { inventedToc, syntheticCalculation } from './ar-helpers.js';
test('AR identifiers use zero-based LBA and the documented freedb seconds, not libdiscid MSF', () => {
  const p = planArV2(inventedToc(2, 75), 6);
  expect(p.identity).toEqual({ trackCount: 2, id1: 225, id2: 601, freedb: 0x05000202 });
  const r = describeArRequest(p);
  expect(r.url).toBe('https://www.accuraterip.com/accuraterip/1/e/0/dBAR-002-000000e1-00000259-05000202.bin');
  expect(r).toMatchObject({ method: 'GET', redirect: 'error', credentials: 'omit' });
  expect(Object.keys(r).sort()).toEqual(['credentials','headers','maxBytes','method','redirect','url']);
});
test('+6 required ranges stay in existing PCM, crossing only adjacent track boundaries', () => {
  const p = planArV2(inventedToc(), 6);
  expect(p.ranges.map(r => [r.start, r.end, r.firstWeight])).toEqual([[2945,7062,2940],[7062,14118,1],[14118,18234,1]]);
  expect(p.totalFrames).toBe(21168);
  expect(p.ranges.every(r => r.start >= 0 && r.end <= p.totalFrames)).toBe(true);
  expect(planArV2(inventedToc(), -2939).ranges[0]!.start).toBe(0);
  expect(planArV2(inventedToc(), 2940).ranges.at(-1)!.end).toBe(p.totalFrames);
});
test.each([-2940,2941,1.5,NaN])('offset %s is rejected instead of padding', offset => {
  expect(() => planArV2(inventedToc(), offset)).toThrow();
});
test('single track applies both edge exclusions; too-short range fails', () => {
  const p = planArV2(inventedToc(1), 6);
  expect(p.ranges[0]).toMatchObject({ start: 2945, end: 4122, firstWeight: 2940 });
  expect(() => planArV2(inventedToc(1, 9), 6)).toThrow('padding');
});
test.each(['order','length','leadout','HTOA','count','fraction','missing'])('invalid %s TOC fails before a request', kind => {
  const t = inventedToc();
  if (kind === 'order') t.tracks.reverse();
  if (kind === 'length') t.tracks[0]!.expectedSamples--;
  if (kind === 'leadout') t.leadout++;
  if (kind === 'HTOA') t.tracks[0]!.offsetSectors++;
  if (kind === 'count') t.lastTrack++;
  if (kind === 'fraction') t.tracks[1]!.lengthSectors += 0.5;
  if (kind === 'missing') t.tracks.pop();
  expect(() => planArV2(t,6)).toThrow();
});
test('constant unsigned -1 stereo words give v2=-includedCount modulo 2^32 (high word matters)', () => {
  const { calculation: c } = syntheticCalculation(6,[0xffffffff,0xffffffff,0xffffffff]);
  expect(c.checksums.map(t=>t.v2)).toEqual([(-4117)>>>0,(-7056)>>>0,(-4116)>>>0]);
});
test('offset checksum uses actual neighbor values with original per-track weights; PCM is unchanged', () => {
  const { calculation:c, pcm, originalPCM } = syntheticCalculation();
  const all = Buffer.concat(pcm), n = 12*588;
  const reference = [0,1,2].map(track => {
    let sum=0n;
    for(let j=0;j<n;j++) {
      if((track===0 && j<2939)||(track===2 && j>=n-2940)) continue;
      const value=BigInt(all.readUInt32LE((track*n+j+6)*4)), product=value*BigInt(j+1);
      sum=(sum+(product%0x100000000n)+(product/0x100000000n))%0x100000000n;
    }
    return Number(sum);
  });
  expect(c.checksums.map(x=>x.v2)).toEqual(reference);
  expect(pcm).toEqual(originalPCM);
});
test('arbitrary chunk alignment keeps only incomplete frames and gives identical checksums', () => {
  const { calculation:c, pcm, toc }=syntheticCalculation(), sink=new ArV2Accumulator(toc,6,AR_PCM);
  for(let i=0;i<pcm.length;i++) {
    const b=pcm[i]!; for(let p=0;p<b.length;p+=7) sink.write(i+1,b.subarray(p,p+7)); sink.endTrack(i+1);
  }
  expect(sink.finish()).toEqual(c);
});
test.each(['short','unaligned','extra','wrong-track','missing','oversize'])('PCM %s cannot produce a result or recover after failure', kind => {
  const t=inventedToc(), sink=new ArV2Accumulator(t,6,AR_PCM), full=Buffer.alloc(t.tracks[0]!.expectedSamples*4);
  expect(()=>{
    if(kind==='short'||kind==='unaligned') {sink.write(1,full.subarray(kind==='short'?24:1));sink.endTrack(1);}
    if(kind==='extra') sink.write(1,Buffer.alloc(full.length+4));
    if(kind==='wrong-track') sink.write(2,full);
    if(kind==='missing') sink.finish();
    if(kind==='oversize') sink.write(1,Buffer.alloc(1024*1024+1));
  }).toThrow();
  expect(()=>sink.finish()).toThrow();
});
test.each([{...AR_PCM,bits:24},{...AR_PCM,channels:1},{...AR_PCM,sampleRate:48000}])('format mismatch fails', format => {
  expect(()=>new ArV2Accumulator(inventedToc(),6,format)).toThrow('PCM');
});
test('abort closes the numeric sink and never emits a partial checksum', () => {
  const a=new AbortController(), sink=new ArV2Accumulator(inventedToc(),6,AR_PCM,a.signal);
  a.abort(); expect(()=>sink.write(1,Buffer.alloc(4))).toThrow('aborted'); expect(()=>sink.finish()).toThrow();
});
