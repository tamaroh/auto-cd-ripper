import {expect,test} from 'vitest';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {planTags,tagText,checkReadback,type TagSelection} from '../src/tagging/plan.js';
import {tagCopies,copyExclusive,type CopyTagRequest} from '../src/tagging/copy.js';
import {DedicatedRoot} from '../src/metadata/root-policy.js';
import {hashFile} from '../src/verification.js';
import {runProcess,type ProcessRunner} from '../src/process.js';
import {fixture,flacTools,temp} from './helpers.js';
import {metadataFixture,credit,medium,inventedToc,fakeId} from './metadata-helpers.js';

function selection(count=2){
  const f=metadataFixture(count);
  const input:TagSelection={toc:f.toc,lookup:f.lookup,release:f.release,adopt:{releaseId:f.release.id,discNumber:1},outputNames:f.toc.tracks.map(t=>String(t.number).padStart(2,'0')+'.flac')};
  return {f,input};
}
test('explicit exact adoption preserves Japanese, Various Artists, join phrases, MBID roles and disc/track totals',()=>{
  const {f,input}=selection();f.release.title='架空盤 = 日本語';f.release['artist-credit']=[credit('Various Artists',900)];
  f.release.media[0]!.tracks[0]!['artist-credit']=[credit('歌手甲',801,' & '),credit('歌手乙',802)];
  const matching={...f.release.media[0]!,position:2};f.release.media=[medium(inventedToc(1),1),matching];input.adopt.discNumber=2;
  const p=planTags(input),tags=p[0]!.tags;
  expect(tags).toEqual(expect.arrayContaining([['ALBUM','架空盤 = 日本語'],['ALBUMARTIST','Various Artists'],['ARTIST','歌手甲 & 歌手乙'],
    ['DISCNUMBER','2'],['DISCTOTAL','2'],['TOTALDISCS','2'],['TRACKNUMBER','1'],['TRACKTOTAL','2'],['TOTALTRACKS','2'],
    ['MUSICBRAINZ_ALBUMID',f.release.id],['MUSICBRAINZ_TRACKID',fakeId(200)],['MUSICBRAINZ_RELEASETRACKID',fakeId(100)],
    ['MUSICBRAINZ_ARTISTID',fakeId(801)],['MUSICBRAINZ_ARTISTID',fakeId(802)]]));
  expect(p[0]!.outputName).toBe('01.flac');expect(tagText(tags)).toContain('ARTIST=歌手甲 & 歌手乙\n');
});
test.each(['ambiguous','wrong-release','wrong-disc','missing-title','missing-artist','out-of-order','wrong-toc','unsafe-title','unsafe-join'])('reject incomplete/ambiguous metadata: %s',kind=>{
  const {f,input}=selection();
  if(kind==='ambiguous')f.lookup.releases.push({id:fakeId(9)});
  if(kind==='wrong-release')input.adopt.releaseId=fakeId(9);
  if(kind==='wrong-disc')input.adopt.discNumber=2;
  if(kind==='missing-title')Object.assign(f.release,{title:null});
  if(kind==='missing-artist')f.release['artist-credit']=[];
  if(kind==='out-of-order')f.release.media[0]!.tracks.reverse();
  if(kind==='wrong-toc')f.release.media[0]!.discs[0]!.sectors++;
  if(kind==='unsafe-title')f.release.media[0]!.tracks[0]!.title='bad\nTITLE=injected';
  if(kind==='unsafe-join')f.release['artist-credit'][0]!.joinphrase='\ud800';
  expect(()=>tagText(planTags(input)[0]!.tags)).toThrow();
});
test.each([['../escape.flac','02.flac'],['CON.flac','02.flac'],['a:b.flac','02.flac'],['one.flac','ONE.flac'],['é.flac','e\u0301.flac'],['-arg.flac','02.flac'],['trailing.flac.','02.flac']])('unsafe/colliding Windows names are independent of tag values: %j',(...names)=>{
  const {input}=selection();input.outputNames=names;expect(()=>planTags(input)).toThrow();
});
test('readback is an exact multiset, allowing repeated artist IDs but no missing/extra/duplicate fields',()=>{
  const tags=planTags(selection().input)[0]!.tags,text=tagText(tags);
  checkReadback(text,tags);checkReadback(text.trimEnd().split('\n').reverse().join('\r\n')+'\r\n',tags);
  expect(()=>checkReadback(text+'TITLE=wrong\n',tags)).toThrow();expect(()=>checkReadback(text.slice(0,-1),tags)).toThrow();
});

async function setup(count=1){
  const root=await temp(),tools=await flacTools(),{f,input}=selection(count),privateRoot=path.join(root,'private');await mkdir(privateRoot);
  const sources=[];for(let i=1;i<=count;i++){const s=await fixture(44100,root);sources.push({track:i,file:s.file,sha256:await hashFile(s.file)});}
  const runtime=[tools.flac,tools.metaflac,...(process.platform==='win32'?[path.join(path.dirname(tools.metaflac),'libFLAC.dll')]:[])];
  const toolPins=[];for(const file of runtime)toolPins.push({file,sha256:await hashFile(file)});
  const request:CopyTagRequest={...input,policy:'A',storageReadOffsetSamples:0,external:'not-run',ctdb:'not-run',privateRoot,
    jobName:'tag-fixture-'+randomUUID().replaceAll('-',''),sources,tools,toolPins};
  const rootGate=new DedicatedRoot(privateRoot,async()=>({version:1,windows:true,fixedNtfs:true,ownerCurrent:true,privateDacl:true,userFullInheritance:true,ancestorsPlain:true}));
  const calls:Parameters<ProcessRunner>[0][]=[],runner:ProcessRunner=async o=>{calls.push(o);return runProcess(o);};
  const job=path.join(privateRoot,'tagging',request.jobName),audio=path.join(job,'audio');
  return {root,request,f,job,audio,calls,rootGate,runner,run:(port:ProcessRunner=runner,signal?:AbortSignal)=>tagCopies(request,{rootGate,runner:port,...(signal?{signal}:{})})};
}
test('fixture injection tags two separate copies, reads UTF-8 back and independently decodes all PCM before/after',async()=>{
  const s=await setup(2);s.f.release['artist-credit']=[credit('Various Artists',900)];
  s.f.release.media[0]!.tracks[0]!['artist-credit']=[credit('甲',801,' feat. '),credit('乙',802)];
  const before=await Promise.all(s.request.sources.map(x=>readFile(x.file)));
  expect(await s.run()).toMatchObject({status:'review-required',tracks:2,publicationImplemented:false});
  for(let i=0;i<2;i++){
    expect(await readFile(s.request.sources[i]!.file)).toEqual(before[i]);
    const check=JSON.parse(await readFile(path.join(s.job,`track-${i+1}.json`),'utf8'));
    expect(check.audio).toMatchObject({decodeOk:true,decodedSamples:44100,declaredSamples:44100,md5Matches:true});
    expect(check).toMatchObject({sourceUnchanged:true,readbackMatched:true});
    expect(await hashFile(path.join(s.audio,s.request.outputNames[i]!))).not.toBe(s.request.sources[i]!.sha256);
  }
  expect((await readFile(path.join(s.job,'read-1.stdout.log'),'utf8'))).toContain('ARTIST=甲 feat. 乙');
  const result=JSON.parse(await readFile(path.join(s.job,'result.json'),'utf8'));expect(result.external).toBe('not-run');expect(result.ctdb).toBe('not-run');
  const edits=s.calls.filter(c=>c.args.includes('--remove-all-tags'));
  expect(edits).toHaveLength(2);expect(edits.every(c=>c.args.at(-1)!.startsWith(s.audio+path.sep))).toBe(true);
  expect(s.calls.filter(c=>c.args.includes('--decode'))).toHaveLength(4);
});
test('an occupied/partial output job is never adopted or modified, even by a failure marker',async()=>{
  const s=await setup();await mkdir(s.job,{recursive:true});await writeFile(path.join(s.job,'partial.flac'),'retained');
  expect((await s.run()).status).toBe('failed');expect(s.calls).toHaveLength(0);
  expect(await readdir(s.job)).toEqual(['partial.flac']);expect(await readFile(path.join(s.job,'partial.flac'),'utf8')).toBe('retained');
});
test('exclusive copy refuses existing destinations and retains a newly created partial on read failure',async()=>{
  const root=await temp(),source=path.join(root,'missing-source'),destination=path.join(root,'partial-copy.flac');
  await expect(copyExclusive(source,destination,new AbortController().signal)).rejects.toThrow();
  expect(await readFile(destination)).toHaveLength(0);
  await writeFile(destination,'retained existing partial');
  await expect(copyExclusive(source,destination,new AbortController().signal)).rejects.toThrow();
  expect(await readFile(destination,'utf8')).toBe('retained existing partial');
});
test('copy failure preserves existing partial bytes and does not launch a metadata writer',async()=>{
  const s=await setup();
  const result=await tagCopies(s.request,{rootGate:s.rootGate,runner:s.runner,copy:async(_source,destination)=>{
    await writeFile(destination,Buffer.from('partial fixture copy'),{flag:'wx'});throw Error('fixture disk full');
  }});
  expect(result.status).toBe('failed');expect(await readFile(path.join(s.audio,'01.flac'),'utf8')).toBe('partial fixture copy');
  expect(s.calls.some(c=>c.args.includes('--remove-all-tags'))).toBe(false);
  expect(await hashFile(s.request.sources[0]!.file)).toBe(s.request.sources[0]!.sha256);
});
test.each(['source-pin','tool-pin','overlap','partial-companion','short-flac'])('source quality gate rejects %s without tag mutation',async kind=>{
  const s=await setup();
  if(kind==='source-pin')s.request.sources[0]!.sha256='0'.repeat(64);
  if(kind==='tool-pin')s.request.toolPins[0]!.sha256='0'.repeat(64);
  if(kind==='overlap')s.request.privateRoot=path.dirname(s.request.sources[0]!.file);
  if(kind==='partial-companion')await writeFile(s.request.sources[0]!.file+'.temp','incomplete');
  if(kind==='short-flac'){const short=await fixture(44094,s.root);s.request.sources[0]={track:1,file:short.file,sha256:await hashFile(short.file)};}
  const bytes=await readFile(s.request.sources[0]!.file);
  expect((await s.run()).status).toBe('failed');expect(s.calls.some(c=>c.args.includes('--remove-all-tags'))).toBe(false);
  expect(await readFile(s.request.sources[0]!.file)).toEqual(bytes);
});
test.each(['readback','pcm-corrupt','unknown-process','cancel'])('postcopy %s fails closed and preserves the new copy',async kind=>{
  const s=await setup(),c=new AbortController();
  const port:ProcessRunner=async o=>{
    const result=await s.runner(o);
    if(o.args.includes('--remove-all-tags')){
      if(kind==='pcm-corrupt'){const file=o.args.at(-1)!,bytes=await readFile(file);bytes[bytes.length-1]=bytes.at(-1)!^1;await writeFile(file,bytes);}
      if(kind==='unknown-process')return {...result,safeToReleaseLock:false,processState:'unknown'};
      if(kind==='cancel')c.abort('cancel');
    }
    if(kind==='readback'&&o.args.includes('--export-tags-to=-'))return {...result,stdout:result.stdout+'TITLE=extra\n'};
    return result;
  };
  expect((await s.run(port,c.signal)).status).not.toBe('review-required');
  expect(await readdir(s.audio)).toEqual(['01.flac']);expect(await hashFile(s.request.sources[0]!.file)).toBe(s.request.sources[0]!.sha256);
  expect(await readdir(s.job)).not.toContain('result.json');
  if(kind==='unknown-process'){expect(await readdir(s.job)).toContain('recovery-required.json');expect(s.calls.some(o=>o.args.includes('--export-tags-to=-'))).toBe(false);}
});
test('source mutation between copy and metadata write invalidates the whole job',async()=>{
  const s=await setup();let changed=false;
  const port:ProcessRunner=async o=>{
    const result=await s.runner(o);
    if(!changed&&o.args.includes('--remove-all-tags')){changed=true;await writeFile(s.request.sources[0]!.file,Buffer.from('fixture mutation'));}
    return result;
  };
  expect((await s.run(port)).status).toBe('failed');expect(await readdir(s.audio)).toEqual(['01.flac']);expect(await readdir(s.job)).not.toContain('result.json');
});
test('unexpected partial outputs remain preserved and prevent a locally complete result',async()=>{
  const s=await setup();
  const port:ProcessRunner=async o=>{
    const result=await s.runner(o);
    if(o.args.includes('--remove-all-tags'))await writeFile(path.join(s.audio,'extra.partial'),'retained',{flag:'wx'});
    return result;
  };
  expect((await s.run(port)).status).toBe('failed');
  expect(await readFile(path.join(s.audio,'extra.partial'),'utf8')).toBe('retained');expect(await readdir(s.job)).not.toContain('result.json');
});
test('no injected ports means disabled before private input access; ordinary built CLI is also sealed',async()=>{
  expect((await tagCopies(undefined as unknown as CopyTagRequest)).status).toBe('disabled-pending-review');
  const r=await runProcess({executable:process.execPath,args:[path.resolve('dist/cli.js'),'tag','--request','invented-private-file'],timeoutMs:5000});
  expect(r.code).toBe(1);expect(r.stdout).toContain('disabled-pending-review');expect(r.stdout+r.stderr).not.toContain('invented-private-file');
});
