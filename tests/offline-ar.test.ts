import { expect, test, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runOfflineAr } from '../src/offline-ar.js';
import { JobStore } from '../src/staging.js';
import { StopControl } from '../src/model.js';
import { runProcess, type ProcessRunner } from '../src/process.js';
import { hashFile } from '../src/verification.js';
import { config, fixture, flacTools, normalProcess, temp } from './helpers.js';

async function sourceJob(frames=44100, count=1) {
  const root=await temp(), source=path.join(root,'completed job'), tools=await flacTools();await mkdir(source);
  const cfg=config(path.join(root,'new staging'));cfg.tools={...cfg.tools,...tools};
  cfg.expectedToc={firstTrack:1,lastTrack:count,leadout:150+75*count,tracks:Array.from({length:count},(_,i)=>({
    number:i+1,offsetSectors:150+i*75,lengthSectors:75,expectedSamples:44100,
  }))};
  const inventory:{path:string;bytes:number;sha256:string}[]=[], inputs:string[]=[];
  for(let n=1;n<=count;n++) {
    const fixtureFile=await fixture(frames,root), label=String(n).padStart(2,'0'), directory=path.join(source,'track-'+label);
    await mkdir(directory);const file=path.join(directory,label+'.flac');await copyFile(fixtureFile.file,file);inputs.push(file);
    inventory.push({path:`track-${label}/${label}.flac`,bytes:(await readFile(file)).length,sha256:await hashFile(file)});
  }
  const save=async(name:string,value:unknown)=>writeFile(path.join(source,name),JSON.stringify(value));
  await save('request.json',{expectedToc:cfg.expectedToc,policy:'A',storageReadOffsetSamples:0});
  await save('inventory.json',inventory);await save('result.json',{status:'review-required'});
  await save('tools.json',{flacSHA256:await hashFile(tools.flac),metaflacSHA256:await hashFile(tools.metaflac)});
  return {root,source,cfg,inputs,inventory,save};
}
test('real synthetic FLAC flows once into MD5/length and AR sink without new audio output',async()=>{
  const s=await sourceJob(44100,2), job=await JobStore.create(s.cfg.stagingRoot), original=await Promise.all(s.inputs.map(f=>hashFile(f)));
  const result=await runOfflineAr(s.cfg,s.source,6,job);
  expect(result).toMatchObject({kind:'offline-ar-v2',status:'review-required',calculationValid:true,ctdb:'not-run',external:{status:'not-run'}});
  expect(result.calculation!.checksums).toEqual([{track:1,v2:0},{track:2,v2:0}]);
  expect(result.audio.every(a=>a.decodeOk&&a.md5Matches&&a.decodedSamples===44100&&a.pcmMD5===a.streamInfoMD5)).toBe(true);
  expect(await Promise.all(s.inputs.map(f=>hashFile(f)))).toEqual(original);
  expect((await readdir(job.directory,{recursive:true})).some(n=>/\.(flac|wav|raw|pcm)(\.temp)?$/i.test(n))).toBe(false);
  expect(await readdir(path.join(s.cfg.stagingRoot,'locks'))).toEqual([]);
  expect(JSON.parse(await readFile(path.join(job.directory,'result.json'),'utf8')).calculationValid).toBe(true);
});
test('valid 44,094-frame FLAC is rejected for a 44,100-frame TOC without publishing a checksum',async()=>{
  const s=await sourceJob(44094), job=await JobStore.create(s.cfg.stagingRoot), before=await hashFile(s.inputs[0]!);
  const r=await runOfflineAr(s.cfg,s.source,6,job);
  expect(r.status).toBe('failed');expect(r.calculationValid).toBe(false);expect(r.calculation).toBeNull();
  expect(r.audio[0]!.declaredSamples).toBe(44094);expect(await hashFile(s.inputs[0]!)).toBe(before);
});
test.each(['toc','inventory','duplicate','extra-track','partial-temp','tool-hash','failed-source'])('invalid %s source fails before any tool starts',async kind=>{
  const s=await sourceJob();
  if(kind==='toc') await s.save('request.json',{policy:'A',storageReadOffsetSamples:0,expectedToc:{}});
  if(kind==='inventory') s.inventory[0]!.sha256='0'.repeat(64);
  if(kind==='duplicate') s.inventory.push({...s.inventory[0]!});
  if(['inventory','duplicate'].includes(kind)) await s.save('inventory.json',s.inventory);
  if(kind==='extra-track') await mkdir(path.join(s.source,'track-02'));
  if(kind==='partial-temp') await writeFile(s.inputs[0]!+'.temp','PARTIAL');
  if(kind==='tool-hash') await s.save('tools.json',{flacSHA256:'0'.repeat(64),metaflacSHA256:'0'.repeat(64)});
  if(kind==='failed-source') await s.save('result.json',{status:'failed'});
  const runner=vi.fn<ProcessRunner>(runProcess), job=await JobStore.create(s.cfg.stagingRoot,runner);
  const r=await runOfflineAr(s.cfg,s.source,6,job);
  expect(r.status).toBe('failed');expect(r.calculation).toBeNull();expect(runner).not.toHaveBeenCalled();
});
test('valid stream with corrupted STREAMINFO MD5 cannot make an accepted calculation',async()=>{
  const s=await sourceJob(), b=await readFile(s.inputs[0]!);b[26]=b[26]!^1;await writeFile(s.inputs[0]!,b);
  s.inventory[0]!.sha256=await hashFile(s.inputs[0]!);await s.save('inventory.json',s.inventory);
  const job=await JobStore.create(s.cfg.stagingRoot), r=await runOfflineAr(s.cfg,s.source,6,job);
  expect(r.calculation).toBeNull();expect(r.calculationValid).toBe(false);expect(r.audio[0]!.md5Matches).toBe(false);
  expect(await hashFile(s.inputs[0]!)).toBe(s.inventory[0]!.sha256);
});
test.each([0,1,2])('independent format field %i must pass before PCM is consumed',async field=>{
  const s=await sourceJob();let decodes=0;
  const runner:ProcessRunner=async options=>{
    if(options.args.includes('--decode'))decodes++;
    const r=await runProcess(options);
    if(options.args.includes('--show-sample-rate')) {
      const lines=r.stdout.trim().split(/\r?\n/);lines[field]=String([48000,24,1][field]);r.stdout=lines.join('\n');
    }
    return r;
  };
  const job=await JobStore.create(s.cfg.stagingRoot,runner), r=await runOfflineAr(s.cfg,s.source,6,job);
  expect(r.calculationValid).toBe(false);expect(r.calculation).toBeNull();expect(decodes).toBe(0);
});
test('exit 0 plus a matching short-PCM MD5 still fails the independent full-length gate',async()=>{
  const s=await sourceJob(), short=Buffer.alloc(44094*4), md5=createHash('md5').update(short).digest('hex');
  const runner:ProcessRunner=async options=>{
    if(options.args.includes('--decode')) {options.onStdout?.(short);return {...normalProcess,stderr:''};}
    const r=await runProcess(options), lines=r.stdout.trim().split(/\r?\n/);lines[4]=md5;r.stdout=lines.join('\n');return r;
  };
  const job=await JobStore.create(s.cfg.stagingRoot,runner), r=await runOfflineAr(s.cfg,s.source,6,job);
  expect(r.audio[0]).toMatchObject({decodeOk:true,md5Matches:true,decodedSamples:44094});
  expect(r.calculationValid).toBe(false);expect(r.calculation).toBeNull();
});
test.each(['changed-bytes','same-bytes-rewrite','manifest'])('%s after track verification invalidates the entire album',async kind=>{
  const s=await sourceJob(44100,2), job=await JobStore.create(s.cfg.stagingRoot), record=job.record.bind(job);
  let changed=false;
  job.record=async(type,detail)=>{
    await record(type,detail);
    if(type==='offline-track-end'&&!changed) {
      changed=true;
      if(kind==='manifest') await s.save('tools.json',{unexpected:true});
      else {const b=await readFile(s.inputs[0]!);await writeFile(s.inputs[0]!,kind==='changed-bytes'?Buffer.concat([b,Buffer.from([0])]):b);}
    }
  };
  const r=await runOfflineAr(s.cfg,s.source,6,job);
  expect(r.status).toBe('failed');expect(r.calculationValid).toBe(false);expect(r.calculation).toBeNull();
  expect((await readdir(job.directory)).includes('offline-after.json')).toBe(true);
});
test('stop during awaited track journal cannot accept PCM already decoded or start the next track',async()=>{
  const s=await sourceJob(44100,2), job=await JobStore.create(s.cfg.stagingRoot), record=job.record.bind(job), stop=new StopControl();
  job.record=async(type,detail)=>{await record(type,detail);if(type==='offline-track-end')stop.force('cancel');};
  const r=await runOfflineAr(s.cfg,s.source,6,job,stop);
  expect(r.status).toBe('stopped');expect(r.calculation).toBeNull();expect(r.audio).toHaveLength(1);
  expect(await readdir(path.join(s.cfg.stagingRoot,'locks'))).toEqual([]);
});
test('stop during the final awaited evidence write cannot accept a finished numeric sink',async()=>{
  const s=await sourceJob(), job=await JobStore.create(s.cfg.stagingRoot), save=job.save.bind(job), stop=new StopControl();
  job.save=async(name,value)=>{await save(name,value);if(name==='offline-after.json')stop.force('cancel');};
  const r=await runOfflineAr(s.cfg,s.source,6,job,stop);
  expect(r.status).toBe('stopped');expect(r.calculationValid).toBe(false);expect(r.calculation).toBeNull();
  expect(r.audio[0]!.decodeOk).toBe(true);
});
test('unknown decoder activity retains recovery lock and starts no further tool',async()=>{
  const s=await sourceJob(44100,2);let decodes=0;
  const runner:ProcessRunner=async options=>{
    if(options.args.includes('--decode')){decodes++;return {...normalProcess,processState:'unknown',safeToReleaseLock:false};}
    return runProcess(options);
  };
  const job=await JobStore.create(s.cfg.stagingRoot,runner), r=await runOfflineAr(s.cfg,s.source,6,job);
  expect(r.status).toBe('failed');expect(r.calculation).toBeNull();expect(decodes).toBe(1);
  expect(await readdir(path.join(s.cfg.stagingRoot,'locks'))).toHaveLength(1);
  expect((await readdir(job.directory)).includes('recovery-required.json')).toBe(true);
});
test('job deadline aborts the owned reader and never accepts incomplete numbers',async()=>{
  const s=await sourceJob();s.cfg.jobTimeoutMs=1000;let entered=false;
  const runner:ProcessRunner=async options=>{
    if(options.args.includes('--decode')) {
      entered=true;
      await new Promise<void>(resolve=>{if(options.signal?.aborted)resolve();else options.signal?.addEventListener('abort',()=>resolve(),{once:true});});
      return {...normalProcess,code:null,termination:'aborted'};
    }
    return runProcess(options);
  };
  const job=await JobStore.create(s.cfg.stagingRoot,runner), r=await runOfflineAr(s.cfg,s.source,6,job);
  expect(entered).toBe(true);expect(r.status).toBe('failed');expect(r.calculation).toBeNull();
});
test('built offline CLI returns native 2 with no real optical/network access or console CRCs',async()=>{
  const s=await sourceJob(), cfgPath=path.join(s.root,'offline config.json');
  const tocText='First track : 1\nLast track : 1\nLength : 225 sectors ( 00:03.00)\nTrack 1 : 150 75 ( 00:01.00)\n';
  await writeFile(cfgPath,JSON.stringify({...s.cfg,expectedTocText:tocText}));
  const r=await runProcess({executable:process.execPath,args:[path.resolve('dist/cli.js'),'offline-ar','--config',cfgPath,
    '--input-job',s.source,'--offset','6'],timeoutMs:30000});
  expect(r.code,r.stderr).toBe(2);expect(r.stdout).toContain('"calculationValid":true');
  expect(r.stdout).not.toContain('checksums');expect(r.stdout).not.toContain('pcmMD5');
});
test.each(['validate','offline-ar'])('built %s handles first SIGINT according to its documented stop boundary',async command=>{
  const s=await sourceJob(44100,2), cfgPath=path.join(s.root,'stop config.json'), tocPath=path.join(s.root,'toc.txt');
  const tocText='First track : 1\nLast track : 2\nLength : 300 sectors ( 00:04.00)\nTrack 1 : 150 75 ( 00:01.00)\nTrack 2 : 225 75 ( 00:01.00)\n';
  await writeFile(cfgPath,JSON.stringify({...s.cfg,expectedTocText:tocText}));await writeFile(tocPath,tocText);
  const audioDir=path.join(s.root,'audio-only');await mkdir(audioDir);
  for(let i=0;i<2;i++)await copyFile(s.inputs[i]!,path.join(audioDir,String(i+1).padStart(2,'0')+'.flac'));
  const counter=path.join(s.root,'decode-count.txt'), preload=path.join(s.root,'emit-stop.mjs');
  // Inject JS SIGINT at the actual decoder spawn, not a Windows physical keypress.
  await writeFile(preload,`import cp from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {writeFileSync} from 'node:fs';
const launch=cp.spawn;let count=0;
cp.spawn=function(file,args,options){const child=launch(file,args,options);
if(args.includes('--decode')){writeFileSync(${JSON.stringify(counter)},String(++count));queueMicrotask(()=>process.emit('SIGINT'));}return child;};
syncBuiltinESMExports();\n`);
  const before=await Promise.all(s.inputs.map(f=>hashFile(f)));
  const args=[path.resolve('dist/cli.js'),command,'--config',cfgPath,...(command==='validate'
    ?['--toc',tocPath,'--audio-dir',audioDir]:['--input-job',s.source,'--offset','6'])];
  const r=await runProcess({executable:process.execPath,args:['--import',pathToFileURL(preload).href,...args],timeoutMs:30000});
  expect(r.code,r.stderr).toBe(3);expect(await readFile(counter,'utf8')).toBe('1');
  const directory=JSON.parse(r.stdout.split(/\r?\n/)[0]!).jobDirectory as string;
  const result=JSON.parse(await readFile(path.join(directory,'result.json'),'utf8'));
  expect(result.status).toBe('stopped');
  if(command==='offline-ar'){expect(result.calculationValid).toBe(false);expect(result.calculation).toBeNull();}
  expect(await Promise.all(s.inputs.map(f=>hashFile(f)))).toEqual(before);
});
