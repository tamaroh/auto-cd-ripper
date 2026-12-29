import {expect,test} from 'vitest';
import {discIdentity} from '../src/metadata/discid.js';
import {windowsComponentIssues,componentCollisions} from '../src/metadata/windows.js';
import {inventedToc} from './metadata-helpers.js';
test('invented two-track TOC matches independent .NET SHA-1/804-char ASCII reference',()=>{
  const input=inventedToc(),before=structuredClone(input),identity=discIdentity(input);
  expect(identity.id).toBe('9rX8ENxM5qZtjjgCE_Uu0r8n46E-');
  expect(identity.id).toMatch(/^[A-Za-z0-9._]{27}-$/);expect(input).toEqual(before);
  input.tracks[0]!.offsetSectors++;expect(identity.toc.tracks[0]!.offsetSectors).toBe(150);
});
test('99-track fill and changing offsets produce stable independent identities',()=>{
  expect(discIdentity(inventedToc(99)).id).toHaveLength(28);
  expect(discIdentity(inventedToc(1)).id).not.toBe(discIdentity(inventedToc()).id);
});
test.each(['count','order','length','fraction','leadout','missing','first'])('bad %s TOC rejected before planning',kind=>{
  const t=inventedToc();
  if(kind==='count')t.lastTrack=100;if(kind==='order')t.tracks.reverse();
  if(kind==='length')t.tracks[0]!.expectedSamples--;
  if(kind==='fraction')t.tracks[0]!.offsetSectors+=0.5;
  if(kind==='leadout')t.leadout=500000;if(kind==='missing')t.tracks.pop();if(kind==='first')t.firstTrack=2;
  expect(()=>discIdentity(t)).toThrow();
});
test.each(['../x','C:\\x','x:y','CON','CON .txt',' CON','nul.txt','COM¹','LPT9.mp3','x.','x ','a\0b','x\u202ey','\ud800','..',''])('unsafe Windows candidate %j is rejected, not rewritten',name=>{
  expect(windowsComponentIssues(name).length).toBeGreaterThan(0);
});
test('Japanese/credits remain unchanged; case/NFC collisions are distinct from metadata',()=>{
  expect(windowsComponentIssues('架空のアルバム')).toEqual([]);
  expect(windowsComponentIssues('作家甲 & 作家乙')).toEqual([]);
  expect(componentCollisions(['A','a'])).toBe(true);
  expect(componentCollisions(['e\u0301','é'])).toBe(true);
  expect(componentCollisions(['01 曲','02 曲'])).toBe(false);
});
