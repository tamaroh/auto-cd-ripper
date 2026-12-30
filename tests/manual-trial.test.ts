import {randomUUID} from 'node:crypto';
import {copyFile,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {expect,test} from 'vitest';
import {bindInput,sourceNames,validationNames} from '../src/metadata/input.js';
import {digest} from '../src/metadata/private-store.js';
import {DedicatedRoot} from '../src/metadata/root-policy.js';
import {runOfflineAr} from '../src/offline-ar.js';
import {JobStore} from '../src/staging.js';
import {runProcess,type ProcessRunner} from '../src/process.js';
import {composeBoundManualRecord,manualTrialPin,runManualTrial,type ManualTrialPlan} from '../src/tagging/manual-trial.js';
import {config,fixture,flacTools,temp} from './helpers.js';
import {inventedToc} from './metadata-helpers.js';

const proof={version:1,windows:true,fixedNtfs:true,ownerCurrent:true,privateDacl:true,userFullInheritance:true,ancestorsPlain:true};
async function setup(){
  const root=await temp(),source=path.join(root,'source'),privateRoot=path.join(root,'private'),toc=inventedToc(1),tools=await flacTools();
  await mkdir(source);await mkdir(path.join(source,'track-01'));await mkdir(privateRoot);
  const file=path.join(source,'track-01','01.flac');await copyFile((await fixture(44100,root)).file,file);
  const save=async(dir:string,name:string,v:unknown)=>writeFile(path.join(dir,name),JSON.stringify(v));
  const hash=async(f:string)=>digest(await readFile(f));
  await save(source,'request.json',{policy:'A',storageReadOffsetSamples:0,expectedToc:toc});
  await save(source,'inventory.json',[{path:'track-01/01.flac',bytes:(await readFile(file)).length,sha256:await hash(file)}]);
  await save(source,'tools.json',{flacSHA256:await hash(tools.flac),metaflacSHA256:await hash(tools.metaflac)});
  await save(source,'result.json',{status:'review-required'});
  const cfg=config(path.join(root,'offline'));cfg.expectedToc=toc;cfg.tools={...cfg.tools,...tools};
  const validation=await JobStore.create(cfg.stagingRoot);expect((await runOfflineAr(cfg,source,6,validation)).calculationValid).toBe(true);
  const requestFile=path.join(root,'bound-request.json'),request={version:1,toc,sourceJob:source,validationJob:validation.directory,
    sourceManifests:Object.fromEntries(await Promise.all(sourceNames.map(async n=>[n,await hash(path.join(source,n))]))),
    validationManifests:Object.fromEntries(await Promise.all(validationNames.map(async n=>[n,await hash(path.join(validation.directory,n))])))};
  await save(root,'bound-request.json',request);const requestSHA256=await hash(requestFile),signal=new AbortController().signal;
  const fields={album:'架空/盤?',albumArtist:'Various Artists',discNumber:1,discCount:2,tracks:[{number:1,title:'架空曲',artist:'甲 feat. 乙'}]};
  const {record,sourceClaim}=await composeBoundManualRecord(fields,requestFile,requestSHA256,signal);
  const rootGate=new DedicatedRoot(privateRoot,async()=>proof);await rootGate.verify(privateRoot,signal);
  const recordFile=path.join(privateRoot,'manual-record.json');await save(privateRoot,'manual-record.json',record);
  const runtime=[tools.flac,tools.metaflac,...(process.platform==='win32'?[path.join(path.dirname(tools.flac),'libFLAC.dll')]:[])];
  const plan:ManualTrialPlan={version:1,operation:'copy-only-manual-tag',requestFile,requestSHA256,sourceClaim,recordFile,recordSHA256:await hash(recordFile),
    storage:{policy:'A',storageReadOffsetSamples:0,external:'not-run',ctdb:'not-run',privateRoot,jobName:'tag-fixture-'+randomUUID().replaceAll('-',''),tools,
      toolPins:await Promise.all(runtime.map(async file=>({file,sha256:await hash(file)})))}};
  const calls:Parameters<ProcessRunner>[0][]=[],privacy:{file:string;isFile:boolean}[]=[];
  const runner:ProcessRunner=async o=>{calls.push(o);return runProcess(o);};
  const ports={rootGate,runner,fileProbe:async(file:string)=>{privacy.push({file,isFile:true});return proof;},directoryProbe:async(file:string)=>{privacy.push({file,isFile:false});return proof;}};
  const approval=()=>({planSHA256:manualTrialPin(plan),operation:'copy-only-manual-tag' as const,userConfirmed:true as const});
  return {root,source,file,hash,plan,record,ports,calls,privacy,approval,save,signal,job:path.join(privateRoot,'tagging',plan.storage.jobName),
    once:path.join(privateRoot,`${plan.storage.jobName}.approval-once.json`),run:()=>runManualTrial(plan,approval(),ports)};
}

test('review wrapper is sealed without ports before any reads',async()=>{
  expect((await runManualTrial({} as ManualTrialPlan,{} as Parameters<typeof runManualTrial>[1])).status).toBe('disabled-pending-review');
});
test('external binding → display-only composition → pinned one-shot copy tagging; originals and Phase2 evidence unchanged',async()=>{
  const s=await setup(),input=await bindInput(s.plan.requestFile,s.plan.requestSHA256,s.signal),before=await Promise.all(input.files.map(f=>readFile(f.file)));
  expect(await s.run()).toMatchObject({status:'review-required',tracks:1,metadataProvenance:'manual-review',musicBrainz:'not-run',external:'not-run',ctdb:'not-run',publicationImplemented:false});
  expect(s.calls.every(c=>c.timeoutMs<=30000&&!!c.signal)).toBe(true);expect(s.calls).toHaveLength(6);
  expect(s.privacy.some(p=>p.file.endsWith('01.flac')&&p.isFile)).toBe(true);expect(s.privacy.some(p=>p.file===s.job&&!p.isFile)).toBe(true);
  for(const [i,f] of input.files.entries())expect(await readFile(f.file)).toEqual(before[i]);
  const once=await readFile(s.once),count=s.calls.length;expect((await s.run()).status).toBe('failed');expect(s.calls).toHaveLength(count);expect(await readFile(s.once)).toEqual(once);
});
test.each(['toc','source','request-pin','source-claim','approval','root','runtime'])('mixed/stale %s fails before any tagging native call',async kind=>{
  const s=await setup();let approval=s.approval();
  if(kind==='toc'){s.record.toc.leadout+=75;s.record.toc.tracks[0]!.lengthSectors+=75;s.record.toc.tracks[0]!.expectedSamples+=44100;}
  if(kind==='source')s.record.tracks[0]!.sourceSHA256='0'.repeat(64);
  if(kind==='toc'||kind==='source'){await s.save(s.plan.storage.privateRoot,'manual-record.json',s.record);s.plan.recordSHA256=await s.hash(s.plan.recordFile);}
  if(kind==='request-pin')s.plan.requestSHA256='0'.repeat(64);if(kind==='source-claim')s.plan.sourceClaim='0'.repeat(64);
  if(kind==='approval')s.plan.recordSHA256='0'.repeat(64);if(kind==='root')s.plan.storage.privateRoot=s.root;
  if(kind==='runtime')s.plan.storage.toolPins[0]!.sha256='0'.repeat(64);
  if(kind!=='approval')approval=s.approval();expect((await runManualTrial(s.plan,approval,s.ports)).status).toBe('failed');expect(s.calls).toHaveLength(0);
});
test('privacy failure and cancelled preflight consume no approval; no native execution',async()=>{
  const s=await setup();expect((await runManualTrial(s.plan,s.approval(),{...s.ports,fileProbe:async()=>({...proof,privateDacl:false})})).status).toBe('failed');
  expect(await readdir(s.plan.storage.privateRoot)).not.toContain(path.basename(s.once));
  const c=new AbortController();c.abort('cancel');expect((await runManualTrial(s.plan,s.approval(),{...s.ports,signal:c.signal})).status).toBe('failed');expect(s.calls).toHaveLength(0);
});
test('changed bound manifest during native work cannot yield an accepted result; once and partial job retained',async()=>{
  const s=await setup(),original=await readFile(s.file);let changed=false;
  const runner:ProcessRunner=async o=>{const result=await s.ports.runner(o);if(!changed){changed=true;await writeFile(path.join(s.source,'result.json'),'{}');}return result;};
  expect((await runManualTrial(s.plan,s.approval(),{...s.ports,runner})).status).toBe('failed');
  expect(await readFile(s.file)).toEqual(original);expect(await readdir(s.job)).toContain('failure.json');expect(await readFile(s.once)).toBeDefined();expect(s.calls).toHaveLength(1);
});
test('same approved plan has one exclusive winner; concurrent duplicate never starts another native run',async()=>{
  const s=await setup(),results=await Promise.all([s.run(),s.run()]);
  expect(results.map(r=>r.status).sort()).toEqual(['failed','review-required']);expect(s.calls).toHaveLength(6);
});
test('copy failure retains partial output/approval/failure evidence and never edits a tag',async()=>{
  const s=await setup(),before=await readFile(s.file);
  const copy=async(_src:string,dst:string)=>{await writeFile(dst,Buffer.alloc(16),{flag:'wx'});throw Error('fixture interrupted copy');};
  expect((await runManualTrial(s.plan,s.approval(),{...s.ports,copy})).status).toBe('failed');
  expect(await readFile(path.join(s.job,'audio','01.flac'))).toEqual(Buffer.alloc(16));expect(await readFile(s.file)).toEqual(before);
  expect(await readdir(s.job)).toContain('failure.json');expect(await readFile(s.once)).toBeDefined();expect(s.calls.some(c=>c.args.includes('--remove-all-tags'))).toBe(false);
});
