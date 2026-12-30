import {expect,test} from 'vitest';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {temp,fixture,flacTools} from './helpers.js';
import {inventedToc} from './metadata-helpers.js';
import {runProcess,type ProcessRunner} from '../src/process.js';
import {DedicatedRoot} from '../src/metadata/root-policy.js';
import {hashFile} from '../src/verification.js';
import {digest} from '../src/metadata/private-store.js';
import {manualContentPin,planManualTags,validateManualRecord,composeManualRecord,type ManualRecord} from '../src/tagging/manual-record.js';
import {tagManualRecord} from '../src/tagging/manual.js';
import type {CopyTagStorage} from '../src/tagging/copy.js';

function record():ManualRecord{return {version:1,provenance:'manual-review',album:'架空/盤?',albumArtist:'Various Artists',discNumber:1,discCount:2,toc:inventedToc(2),tracks:[1,2].map(n=>({number:n,title:'架空曲'+n,artist:n===1?'甲 feat. 乙':'演奏家丙',sourceFile:path.resolve('invented-source',n+'.flac'),sourceSHA256:'a'.repeat(64),outputName:String(n).padStart(2,'0')+'.flac'}))};}
function selection(r:ManualRecord){return {toc:r.toc,outputNames:r.tracks.map(t=>t.outputName),manual:{record:r,recordSHA256:'b'.repeat(64),contentPin:manualContentPin(r),userConfirmed:true as const}};}
test('manual review preserves Japanese/VA/join phrase/display punctuation without any MBID tags or exact claim',()=>{
  const r=record(),p=planManualTags(selection(r),r.tracks.map(t=>({track:t.number,file:t.sourceFile,sha256:t.sourceSHA256})));
  expect(p[0]!.tags).toEqual(expect.arrayContaining([['ALBUM','架空/盤?'],['ALBUMARTIST','Various Artists'],['ARTIST','甲 feat. 乙'],['DISCNUMBER','1'],['DISCTOTAL','2']]));
  expect(p.flatMap(t=>t.tags).some(([k])=>k.startsWith('MUSICBRAINZ'))).toBe(false);expect(p[0]!.outputName).toBe('01.flac');
});
test.each(['missing-album','missing-artist','mbid','track-mbid','toc-extra','wrong-order','wrong-count','bad-disc','control','unsafe-path','case-collision'])('manual record rejects %s without guessing',kind=>{
  const r=record();if(kind==='missing-album')r.album='';if(kind==='missing-artist')r.tracks[0]!.artist='';
  if(kind==='mbid')Object.assign(r,{musicbrainzAlbumId:'invented'});if(kind==='track-mbid')Object.assign(r.tracks[0]!,{recordingId:'invented'});
  if(kind==='toc-extra')Object.assign(r.toc,{lookup:'invented'});if(kind==='wrong-order')r.tracks.reverse();if(kind==='wrong-count')r.tracks.pop();
  if(kind==='bad-disc')r.discNumber=3;if(kind==='control')r.album='bad\nTITLE=wrong';if(kind==='unsafe-path')r.tracks[0]!.outputName='../escape.flac';if(kind==='case-collision'){r.tracks[0]!.outputName='A.flac';r.tracks[1]!.outputName='a.flac';}
  expect(()=>validateManualRecord(r)).toThrow();
});
test('confirmation binds immutable manual content and the same ordered TOC/source set',()=>{
  const r=record(),s=selection(r),sources=r.tracks.map(t=>({track:t.number,file:t.sourceFile,sha256:t.sourceSHA256}));
  r.album='changed after review';expect(()=>planManualTags(s,sources)).toThrow();r.album='架空/盤?';sources.reverse();expect(()=>planManualTags(s,sources)).toThrow();
});
test('minimal UX composes user display fields with confirmed local TOC/pins without manual hash entry or guessed values',()=>{
  const r=record(),composed=composeManualRecord({album:r.album,albumArtist:r.albumArtist,discNumber:r.discNumber,discCount:r.discCount,tracks:r.tracks.map(({number,title,artist})=>({number,title,artist}))},
    {toc:r.toc,sources:r.tracks.map(t=>({track:t.number,file:t.sourceFile,sha256:t.sourceSHA256})),outputNames:r.tracks.map(t=>t.outputName)});
  expect(composed).toEqual(r);expect(composed).not.toHaveProperty('releaseId');
});
async function setup(frames=44100){
  const root=await temp(),privateRoot=path.join(root,'private');await mkdir(privateRoot);const tools=await flacTools(),r=record();
  for(const [i,t] of r.tracks.entries()){const f=await fixture(i===0?frames:44100,root);t.sourceFile=f.file;t.sourceSHA256=await hashFile(f.file);}
  const file=path.join(root,'manual-record.json'),save=async()=>{await writeFile(file,JSON.stringify(r,null,2)+'\n');return {recordSHA256:await hashFile(file),userConfirmed:true as const};};
  const confirmation=await save(),runtime=[tools.flac,tools.metaflac,...(process.platform==='win32'?[path.join(path.dirname(tools.metaflac),'libFLAC.dll')]:[])],toolPins=[];
  for(const file of runtime)toolPins.push({file,sha256:await hashFile(file)});
  const storage:Omit<CopyTagStorage,'sources'>={policy:'A',storageReadOffsetSamples:0,external:'not-run',ctdb:'not-run',privateRoot,jobName:'tag-fixture-'+randomUUID().replaceAll('-',''),tools,toolPins};
  const rootGate=new DedicatedRoot(privateRoot,async()=>({version:1,windows:true,fixedNtfs:true,ownerCurrent:true,privateDacl:true,userFullInheritance:true,ancestorsPlain:true}));
  const calls:Parameters<ProcessRunner>[0][]=[],runner:ProcessRunner=async o=>{calls.push(o);return runProcess(o);},job=path.join(privateRoot,'tagging',storage.jobName);
  return {r,file,save,confirmation,storage,rootGate,calls,runner,job,run:(port:ProcessRunner=runner)=>tagManualRecord(file,confirmation,storage,{rootGate,runner:port})};
}
test('confirmed local record drives offline copy-only full decode/readback, with manual provenance and no inherited MBIDs',async()=>{
  const s=await setup();
  // Seed a tag only on a NEW synthetic fixture before the reviewed source baseline, never on user audio.
  const seed=await runProcess({executable:s.storage.tools.metaflac,args:['--set-tag=MUSICBRAINZ_ALBUMID=10000000-0000-4000-8000-000000000001',s.r.tracks[0]!.sourceFile],timeoutMs:5000});expect(seed.code).toBe(0);
  s.r.tracks[0]!.sourceSHA256=await hashFile(s.r.tracks[0]!.sourceFile);const confirmation=await s.save(),before=await Promise.all(s.r.tracks.map(t=>readFile(t.sourceFile)));
  const result=await tagManualRecord(s.file,confirmation,s.storage,{rootGate:s.rootGate,runner:s.runner});
  expect(result).toMatchObject({status:'review-required',tracks:2,metadataProvenance:'manual-review',publicationImplemented:false});
  const saved=JSON.parse(await readFile(path.join(s.job,'result.json'),'utf8'));
  expect(saved.metadata).toEqual({provenance:'manual-review',recordSHA256:confirmation.recordSHA256,userConfirmed:true,musicBrainz:'not-run'});
  expect(saved.external).toBe('not-run');expect(saved.ctdb).toBe('not-run');
  for(let i=0;i<2;i++){
    const text=await readFile(path.join(s.job,`read-${i+1}.stdout.log`),'utf8');expect(text).not.toContain('MUSICBRAINZ');expect(text).toContain('ALBUM=架空/盤?');
    expect(await readFile(s.r.tracks[i]!.sourceFile)).toEqual(before[i]);
    expect(JSON.parse(await readFile(path.join(s.job,`track-${i+1}.json`),'utf8')).audio).toMatchObject({decodeOk:true,md5Matches:true,declaredSamples:44100,decodedSamples:44100});
  }
  expect(s.calls.filter(c=>c.args.includes('--decode'))).toHaveLength(4);
});
test.each(['missing-confirmation','wrong-file-pin','changed-record'])('unconfirmed/stale %s never calls native tools',async kind=>{
  const s=await setup(),confirmation={...s.confirmation};if(kind==='missing-confirmation')Object.assign(confirmation,{userConfirmed:false});if(kind==='wrong-file-pin')confirmation.recordSHA256='0'.repeat(64);if(kind==='changed-record'){s.r.album='new edit';await s.save();}
  expect((await tagManualRecord(s.file,confirmation,s.storage,{rootGate:s.rootGate,runner:s.runner})).status).toBe('failed');expect(s.calls).toHaveLength(0);
});
test.each(['source-pin','short-pcm'])('manual confirmation cannot override independent quality: %s',async kind=>{
  const s=await setup(kind==='short-pcm'?44094:44100);if(kind==='source-pin'){s.r.tracks[0]!.sourceSHA256='0'.repeat(64);Object.assign(s.confirmation,await s.save());}
  expect((await s.run()).status).toBe('failed');expect(s.calls.some(c=>c.args.includes('--remove-all-tags'))).toBe(false);
});
test('record change during native work fails the job, retains the copy and failure evidence',async()=>{
  const s=await setup(),before=await readFile(s.r.tracks[0]!.sourceFile);
  const runner:ProcessRunner=async o=>{const result=await s.runner(o);if(o.args.includes('--remove-all-tags')){s.r.album='unconfirmed later edit';await s.save();}return result;};
  expect((await s.run(runner)).status).toBe('failed');expect(await readdir(s.job)).toContain('failure.json');expect(await readdir(path.join(s.job,'audio'))).toContain('01.flac');
  expect(await readFile(s.r.tracks[0]!.sourceFile)).toEqual(before);
});
test('no ports and normal manual-tag CLI remain sealed without private reads or identifier output',async()=>{
  expect((await tagManualRecord('invented-private',undefined as never,undefined as never)).status).toBe('disabled-pending-review');
  const r=await runProcess({executable:process.execPath,args:[path.resolve('dist/cli.js'),'manual-tag','--record','invented-private'],timeoutMs:5000});
  expect(r.code).toBe(1);expect(r.stdout).toContain('disabled-pending-review');expect(r.stdout+r.stderr).not.toContain('invented-private');
});
