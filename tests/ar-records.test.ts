import { expect, test } from 'vitest';
import { parseArRecords, compareArV2 } from '../src/ar-records.js';
import { AR_MAX_BYTES, AR_MAX_RECORDS } from '../src/ar-plan.js';
import { syntheticCalculation, packedRecord } from './ar-helpers.js';
const {calculation:c}=syntheticCalculation();
const valid=packedRecord(c);
test('packed little-endian records preserve raw confidence and offset-finding CRC separately',()=>{
  const [r]=parseArRecords(valid,c.plan.identity);
  expect(r!.tracks[0]).toEqual({track:1,confidence:17,crc:c.checksums[0]!.v2,offsetFindCRC:0x12340000});
  const report=compareArV2(c,valid);
  expect(report).toMatchObject({status:'all-tracks-matched',calculationVersion:2,verificationOffsetSamples:6});
  expect(report.candidates[0]!.tracks.every(t=>t.matches)).toBe(true);
  expect(report.note).toContain('no DB version flag');
});
test('one full pressing can match alongside unrelated pressings; no track mixing',()=>{
  const other=packedRecord(c,[1,2,3]);
  expect(compareArV2(c,Buffer.concat([other,valid])).status).toBe('all-tracks-matched');
  const a=packedRecord(c,[c.checksums[0]!.v2,2,3]),b=packedRecord(c,[1,c.checksums[1]!.v2,c.checksums[2]!.v2]);
  expect(compareArV2(c,Buffer.concat([a,b])).status).toBe('partial-match');
});
test('multiple full records including duplicates are ambiguous, not arbitrarily selected',()=>{
  expect(compareArV2(c,Buffer.concat([valid,valid])).status).toBe('ambiguous');
});
test('no match, zero confidence and invalid zero CRC cannot become matched',()=>{
  expect(compareArV2(c,packedRecord(c,[1,2,3])).status).toBe('no-match');
  expect(compareArV2(c,packedRecord(c,undefined,0)).status).toBe('no-match');
  const z={...c,checksums:c.checksums.map(x=>({...x,v2:0}))};
  expect(compareArV2(z,packedRecord(z)).status).toBe('no-match');
});
test('published confidence saturation is preserved without inventing an exact count above 200',()=>{
  expect(parseArRecords(packedRecord(c,undefined,200),c.plan.identity)[0]!.tracks[0]!.confidence).toBe(200);
  expect(()=>parseArRecords(packedRecord(c,undefined,201),c.plan.identity)).toThrow('confidence');
});
test.each(['count','id1','id2','freedb','truncated','trailing','html','empty','oversize','too-many'])('malformed %s response rejected',kind=>{
  let b=Buffer.from(valid);
  if(kind==='count') b[0]=2;
  if(kind==='id1') b[1]=b[1]!^1;
  if(kind==='id2') b[5]=b[5]!^1;
  if(kind==='freedb') b[9]=b[9]!^1;
  if(kind==='truncated') b=b.subarray(0,-1);
  if(kind==='trailing') b=Buffer.concat([b,Buffer.from([0])]);
  if(kind==='html') b=Buffer.from('<html>error</html>');
  if(kind==='empty') b=Buffer.alloc(0);
  if(kind==='oversize') b=Buffer.alloc(AR_MAX_BYTES+1);
  if(kind==='too-many') b=Buffer.concat(Array.from({length:AR_MAX_RECORDS+1},()=>valid));
  expect(()=>parseArRecords(b,c.plan.identity)).toThrow();
});
test('wrong identities in even one candidate are rejected rather than silently skipped',()=>{
  const wrong=Buffer.from(valid);wrong[1]=wrong[1]!^1;
  expect(()=>compareArV2(c,Buffer.concat([valid,wrong]))).toThrow('identity');
});
test.each(['short','reorder','invalid-crc'])('incomplete %s calculation rejected',kind=>{
  const bad=structuredClone(c);
  if(kind==='short') bad.totalFrames--;
  if(kind==='reorder') bad.checksums=[...bad.checksums].reverse();
  if(kind==='invalid-crc') bad.checksums=[{track:1,v2:-1},...bad.checksums.slice(1)];
  expect(()=>compareArV2(bad,valid)).toThrow('local');
});
