import {expect,test} from 'vitest';
import {inspectDiscLookup,resolveRelease} from '../src/metadata/resolve.js';
import {metadataFixture,credit,fakeId,inventedToc,medium} from './metadata-helpers.js';
test('strict lookup requires full TOC and one release; full detail resolves without affecting rip state',()=>{
  const f=metadataFixture(),before=structuredClone(f.release);
  expect(inspectDiscLookup(f.identity,f.lookup).detailRequired).toBe(true);
  const r=resolveRelease(f.identity,fakeId(1),f.release);
  expect(r).toMatchObject({status:'resolved',ripVerification:'review-required',tagWritingImplemented:false,publicationImplemented:false});
  expect(r.selected).toMatchObject({title:'架空のアルバム',discNumber:1,discCount:1});
  expect(r.selected!.tracks[0]!.title).toBe('架空曲1');expect(f.release).toEqual(before);
});
test('multiple releases and even exact-looking approximate candidates are never auto selected',()=>{
  const f=metadataFixture();f.lookup.releases.push({id:fakeId(2)});
  expect(inspectDiscLookup(f.identity,f.lookup)).toMatchObject({status:'ambiguous',selected:null,detailRequired:false});
  expect(inspectDiscLookup(f.identity,f.lookup,'approximate-toc')).toMatchObject({status:'review-required',lookupKind:'approximate-toc',selected:null});
});
test.each(['id','offset','sector','stub','empty','duplicate','truncated','null'])('bad lookup %s remains unselected',kind=>{
  const f=metadataFixture();const v:Record<string,unknown>=f.lookup;
  if(kind==='id')v.id='invalid';if(kind==='offset')f.lookup.offsets[0]=f.lookup.offsets[0]!+1;
  if(kind==='sector')v.sectors=999;if(kind==='stub')v.cdstub={};
  if(kind==='empty')v.releases=[];if(kind==='duplicate')f.lookup.releases.push({...f.lookup.releases[0]!});
  if(kind==='truncated')v['release-count']=2;if(kind==='null')v.releases=null;
  const r=inspectDiscLookup(f.identity,v);expect(r.selected).toBeNull();expect(r.detailRequired).toBe(false);
});
test('disc 2 of 3 retains its actual position and Various Artists album credit',()=>{
  const f=metadataFixture();f.release.media=[medium(inventedToc(3),1),medium(f.toc,2),medium(inventedToc(1),3)];
  f.release['artist-credit']=[credit('Various Artists',800)];
  const r=resolveRelease(f.identity,fakeId(1),f.release);
  expect(r.status).toBe('resolved');expect(r.selected).toMatchObject({discNumber:2,discCount:3});
  expect(r.selected!.credits[0]!.name).toBe('Various Artists');
  expect(r.selected!.tracks[0]!.credits[0]!.name).toBe('演奏家1');
});
test('same Disc ID on two media is ambiguous instead of choosing first',()=>{
  const f=metadataFixture();f.release.media.push(medium(f.toc,2));
  expect(resolveRelease(f.identity,fakeId(1),f.release)).toMatchObject({status:'ambiguous',selected:null,mediumCandidates:[1,2]});
});
test('multi-artist credit names/joinphrases are preserved exactly; optional unknown date is not invented',()=>{
  const f=metadataFixture();f.release['artist-credit']=[credit('甲',1,' feat. '),credit('乙',2)];
  const raw={...f.release,date:null};const r=resolveRelease(f.identity,fakeId(1),raw);
  expect(r.selected!.credits.map(c=>c.name+c.joinphrase).join('')).toBe('甲 feat. 乙');
  expect(r.selected).not.toHaveProperty('date');
});
test.each(['release-id','title','credit','track-title','track-credit','position','count','number','disc-position','track-offset','format','disc-toc','pregap','unsafe','duplicate-track','null-join'])('missing/mismatched %s metadata cannot resolve',kind=>{
  const f=metadataFixture(),r=f.release as Record<string,unknown>,m=f.release.media[0]!,t=m.tracks[0]!;
  if(kind==='release-id')r.id=fakeId(2);if(kind==='title')r.title=null;if(kind==='credit')r['artist-credit']=[];
  if(kind==='track-title')(t as Record<string,unknown>).title=null;
  if(kind==='track-credit')(t as Record<string,unknown>)['artist-credit']=null;
  if(kind==='position')m.tracks.reverse();if(kind==='count')m['track-count']++;
  if(kind==='number')t.number='A1';if(kind==='disc-position')m.position=2;if(kind==='track-offset')m['track-offset']=1;
  if(kind==='format')m.format='Unknown';if(kind==='disc-toc')m.discs[0]!.sectors++;
  if(kind==='pregap')(m as Record<string,unknown>).pregap={};if(kind==='unsafe')r.title='CON';
  if(kind==='duplicate-track')m.tracks[1]!.id=t.id;
  if(kind==='null-join')(f.release['artist-credit'][0] as Record<string,unknown>).joinphrase=null;
  const result=resolveRelease(f.identity,fakeId(1),r);expect(result.selected).toBeNull();expect(result.status).toBe('review-required');
});
