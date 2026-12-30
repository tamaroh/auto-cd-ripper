import {expect,test} from 'vitest';
import {copyFile,lstat,mkdir,readFile,readdir,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fixture,temp,normalProcess} from './helpers.js';
import {inventedToc} from './metadata-helpers.js';
import {digest} from '../src/metadata/private-store.js';
import {snapshot,bindInput,sourceNames,validationNames} from '../src/metadata/input.js';
import {LEGACY_HEAD,CHECKPOINT_FILE,importLegacy,prepareInitialCheckpoint,readInitialCheckpoint,type LegacyTrust} from '../src/metadata/legacy-checkpoint.js';
import {windowsInitialBootProbe,proveRestart,type BootObservation} from '../src/metadata/restart-proof.js';
import {exactRequest} from '../src/metadata/http.js';
import {outcome} from '../src/metadata/resolve.js';
import {OBSERVATION_CHECKPOINT} from '../src/metadata/observation-checkpoint.js';
import {OBSERVATION_RECEIPT} from '../src/metadata/observation-wrapper.js';

const signal=()=>new AbortController().signal;
async function legacyFixture(){
  const parent=await temp(),root=path.join(parent,'private'),source=path.join(parent,'source'),validation=path.join(parent,'validation');
  for(const d of [root,source,validation,path.join(root,'control'),path.join(root,'claims'),path.join(root,'requests'),path.join(root,'jobs')])await mkdir(d);
  const save=(dir:string,name:string,value:unknown)=>writeFile(path.join(dir,name),JSON.stringify(value),{flag:'wx'});
  const toc=inventedToc(11),template=await fixture(44100,parent),inventory=[];
  for(let n=1;n<=11;n++){const t=String(n).padStart(2,'0'),dir=path.join(source,'track-'+t);await mkdir(dir);const file=path.join(dir,t+'.flac');await copyFile(template.file,file);inventory.push({path:`track-${t}/${t}.flac`,bytes:(await lstat(file)).size,sha256:digest(await readFile(file))});}
  const fakeTools=[path.join(parent,'fake-flac'),path.join(parent,'fake-metaflac')];for(const f of fakeTools)await writeFile(f,'fictional tool identity');
  await save(source,'request.json',{policy:'A',storageReadOffsetSamples:0,expectedToc:toc});await save(source,'inventory.json',inventory);
  await save(source,'tools.json',{flacSHA256:digest(await readFile(fakeTools[0]!)),metaflacSHA256:digest(await readFile(fakeTools[1]!))});await save(source,'result.json',{status:'review-required'});
  // Fabricated historical validation of newly generated silence; no real disc or metadata, no new decoder claim.
  const before={manifests:await Promise.all(sourceNames.map(n=>snapshot(path.join(source,n),signal()))),files:await Promise.all(inventory.map(f=>snapshot(path.join(source,f.path),signal()))),tools:await Promise.all(fakeTools.map(f=>snapshot(f,signal())))};
  const md5=createHash('md5').update(Buffer.alloc(44100*4)).digest('hex');
  for(const n of ['offline-before.json','offline-after.json'])await save(validation,n,before);
  await save(validation,'offline-request.json',{inputJob:source,toc,storageReadOffsetSamples:0,verificationOffsetSamples:6});
  await save(validation,'result.json',{kind:'offline-ar-v2',status:'review-required',calculationValid:true,ctdb:'not-run',external:{status:'not-run'},publicationImplemented:false,
    audio:inventory.map((f,i)=>({track:i+1,decodeOk:true,md5Matches:true,sha256:f.sha256,sampleRate:44100,bits:16,channels:2,declaredSamples:44100,decodedSamples:44100,pcmMD5:md5,streamInfoMD5:md5,errors:[]}))});
  const prep=path.join(root,'requests','metadata-prep'),job=path.join(root,'jobs','metadata-job');await mkdir(prep);await mkdir(job);
  const manifests=async(dir:string,names:string[])=>Object.fromEntries(await Promise.all(names.map(async n=>[n,digest(await readFile(path.join(dir,n)))])));
  await save(prep,'request.json',{version:1,toc,sourceJob:source,validationJob:validation,sourceManifests:await manifests(source,sourceNames),validationManifests:await manifests(validation,validationNames)});
  const requestFile=path.join(prep,'request.json'),requestPin=digest(await readFile(requestFile)),bound=await bindInput(requestFile,requestPin,signal());
  await save(prep,'verified-input.json',bound.files);await save(prep,'prepared.json',{version:1,status:'prepared-private',requestSHA256:requestPin});
  const policy={version:1,windows:true,fixedNtfs:true,ownerCurrent:true,privateDacl:true,userFullInheritance:true,ancestorsPlain:true};
  await save(prep,'root-policy.json',policy);await save(prep,'invocation.json',{args:['metadata','--request',requestFile,'--request-sha256',requestPin,'--private-root',root],liveEnabled:false});
  const scope='musicbrainz-same-disc-once',approval='user-A-2026-12-30-0848JST';
  await save(root,'context.json',{version:1,scope,root,maxGets:2,approval,sourceJob:source,validationJob:validation});
  await save(root,'session.json',{version:1,scope,root,maxGets:2,approval,requestFile,requestSHA256:requestPin,contextSHA256:digest(await readFile(path.join(root,'context.json')))});
  const sessionPin=digest(await readFile(path.join(root,'session.json')));
  await save(root,'trial-preflight.json',{version:1,reviewedHead:LEGACY_HEAD,rootPrivate:true,sourceBefore:bound.files,compiledRuntimeMatches:true,sessionSHA256:sessionPin});
  await save(root,'trial-controller.json',{version:1,reviewedHead:LEGACY_HEAD,scope,sessionSHA256:sessionPin,maxGets:2});
  await save(root,'review-release.json',{version:1,scope,sessionSHA256:sessionPin,reviewed:true,maxGets:2});await save(root,'run-once.json',{version:1,scope,sessionSHA256:sessionPin,maxGets:2});
  await save(root,'trial-native-process.json',{...normalProcess,code:1,stdout:'fictional unavailable summary',stderr:''});
  await save(path.join(root,'control'),'musicbrainz.lease',{token:'10000000-0000-4000-8000-000000000001',pid:normalProcess.pid});await save(path.join(root,'control'),'rate.json',{notBefore:1});
  await save(path.join(root,'claims'),bound.claim+'.json',{jobDirectory:job});
  await save(job,'request.json',{requestFile,requestSHA256:requestPin,source,validation,toc,storageReadOffsetSamples:0,external:'not-run',ctdb:'not-run',publicationImplemented:false});
  for(const n of ['before.json','after.json'])await save(job,n,bound.files);
  await save(job,'result.json',{kind:'metadata',status:'failed',candidateStatus:'unavailable',sourceUnchanged:true,external:'not-run',ctdb:'not-run',publicationImplemented:false});
  await save(job,'recovery-required.json',{status:'recovery-required',leaseRetained:true});
  await save(job,'response-1.json',{request:exactRequest(bound.identity.id),sent:true,status:null,bodyBase64:'',bytes:0,sha256:digest('')});
  await save(job,'root-policy.json',policy);await save(job,'candidate.json',{resolution:outcome('unavailable',['fictional diagnostic; cause unconfirmed']),ioUncertain:true,provisional:true});
  await save(job,'intent-1.json',{request:exactRequest(bound.identity.id),at:new Date().toISOString()});
  await save(root,'trial-summary-private.json',{preflightPassed:true,reviewedHead:LEGACY_HEAD,trialInvoked:true,getCount:null,confirmedHttpResponses:0,requestIntentCount:1,httpStatuses:[],releaseCandidateCount:null,mediumCandidateCount:0,resolution:'unavailable',preserved:true,originalUnchanged:true,exit:1,external:'not-run',ctdb:'not-run',publicationImplemented:false,processKnownClosed:true,getCountExact:false,getCountUpperBound:1,failureMarker:false,recoveryMarker:true,musicBrainzLeaseRetained:true,receiptReadable:false,stage:'finished'});
  const s=await lstat(root,{bigint:true});await save(root,'metadata-root.json',{version:1,device:String(s.dev),inode:String(s.ino)});
  const trust:LegacyTrust={rootPin:digest(JSON.stringify([root.toLowerCase(),String(s.dev),String(s.ino)])),sessionSHA256:sessionPin,requestSHA256:requestPin};
  const guard=async(r:string,s:AbortSignal)=>{s.throwIfAborted();if(r!==root)throw Error('fixed root required');};
  const bootMs=Date.now()-600000;
  const boot=():BootObservation=>{const now=Date.now()+1000;return {bootMs,observedMs:now,uptimeMs:now-bootMs,startRecord:10,bootRecord:11,bootType:0,clockChanges:0,logComplete:true,priorStartRecord:0,priorStartMs:0};};
  return {root,source,prep,job,trust,guard,boot,mutate:async(relative:string,change:(value:Record<string,unknown>)=>void)=>{const file=path.join(root,relative),r=JSON.parse(await readFile(file,'utf8'));change(r);await writeFile(file,JSON.stringify(r));}};
}
test('imports exact 11-track legacy role/binding structure and appends only a non-executable checkpoint',async()=>{
  const f=await legacyFixture(),before=await importLegacy(f.root,f.trust,f.guard,signal()),names=(await readdir(f.root)).sort();
  expect(before.manifest.roles.source).toBe('trial-preflight.json');expect(before.manifest.roles.request).toMatch(/^requests\/metadata-prep/);
  expect(before.manifest.roles.claim).toMatch(/^claims\/[a-f0-9]{64}\.json$/);expect(before.history).toEqual({wire:'unknown',http:'unknown',clock:'unknown',wireUpperBound:1,retryAfterBoundKnown:false});
  const record=await prepareInitialCheckpoint(f.root,f.trust,{guard:f.guard,observeInitial:async()=>f.boot()},signal()) as {executable:boolean;payload:{checkpoint:Parameters<typeof proveRestart>[1]}};
  expect(record.executable).toBe(false);expect((await readdir(f.root)).sort()).toEqual([...names,CHECKPOINT_FILE].sort());
  expect((await importLegacy(f.root,f.trust,f.guard,signal(),true)).legacyEvidencePin).toBe(before.legacyEvidencePin);
  expect(await readInitialCheckpoint(f.root,f.trust,f.guard,signal())).toEqual(record);
  const p=record.payload.checkpoint;
  expect(proveRestart({...f.boot(),bootMs:p.observedMs+1000,observedMs:p.observedMs+101000,uptimeMs:100000,startRecord:20,bootRecord:21,priorStartRecord:p.startRecord,priorStartMs:p.bootMs},p,p.inventoryPin)).toEqual({priorBootStopped:true,writesDurable:false});
  await expect(prepareInitialCheckpoint(f.root,f.trust,{guard:f.guard,observeInitial:async()=>f.boot()},signal())).rejects.toThrow('retained');
});
test('wrapper import excludes only its two new artifacts and still detects legacy/unknown inventory changes',async()=>{
  const f=await legacyFixture(),before=await importLegacy(f.root,f.trust,f.guard,signal());
  await writeFile(path.join(f.root,OBSERVATION_CHECKPOINT),'{}');await writeFile(path.join(f.root,OBSERVATION_RECEIPT),'{}');
  expect((await importLegacy(f.root,f.trust,f.guard,signal(),false,true)).manifest).toEqual(before.manifest);
  expect((await importLegacy(f.root,f.trust,f.guard,signal())).legacyEvidencePin).not.toBe(before.legacyEvidencePin);
  await writeFile(path.join(f.root,'unknown.json'),'{}');expect((await importLegacy(f.root,f.trust,f.guard,signal(),false,true)).legacyEvidencePin).not.toBe(before.legacyEvidencePin);
  await f.mutate('control/musicbrainz.lease',r=>{r.pid=-1;});await expect(importLegacy(f.root,f.trust,f.guard,signal(),false,true)).rejects.toThrow();
},10000);
test.each(['controller-extra','ended-incomplete','approval-pin','once-pin','claim-mix','source-mix','unknown-version','unknown-result','stopped-controller'])('legacy schema refuses %s before any checkpoint is written',async kind=>{
  const f=await legacyFixture();
  if(kind==='controller-extra')await f.mutate('trial-controller.json',r=>r.trialId='invented');
  if(kind==='ended-incomplete')await f.mutate('trial-native-process.json',r=>r.drainComplete=false);
  if(kind==='approval-pin')await f.mutate('review-release.json',r=>r.sessionSHA256='a'.repeat(64));
  if(kind==='once-pin')await f.mutate('run-once.json',r=>r.maxGets=3);
  if(kind==='claim-mix'){const n=(await readdir(path.join(f.root,'claims')))[0]!;await f.mutate('claims/'+n,r=>r.jobDirectory=f.prep);}
  if(kind==='source-mix')await writeFile(path.join(f.source,'track-01','01.flac'),'changed synthetic fixture');
  if(kind==='unknown-version')await f.mutate('trial-controller.json',r=>r.version=2);
  if(kind==='unknown-result')await f.mutate('trial-summary-private.json',r=>r.resolution='resolved');
  if(kind==='stopped-controller')await writeFile(path.join(f.root,'trial-controller-stopped.json'),'{}');
  let observed=false;await expect(prepareInitialCheckpoint(f.root,f.trust,{guard:f.guard,observeInitial:async()=>{observed=true;return f.boot();}},signal())).rejects.toThrow();
  expect(observed).toBe(false);expect(await readdir(f.root)).not.toContain(CHECKPOINT_FILE);
});
test.each(['hybrid','clock-unknown','missing-log','controller-before-boot'])('initial capture rejects %s',async kind=>{
  const f=await legacyFixture();await expect(prepareInitialCheckpoint(f.root,f.trust,{guard:f.guard,observeInitial:async()=>{
    const b=f.boot();if(kind==='hybrid')b.bootType=1;if(kind==='clock-unknown')b.clockChanges=1;if(kind==='missing-log')b.logComplete=false;if(kind==='controller-before-boot'){b.bootMs=b.observedMs-1;b.uptimeMs=1;}return b;
  }},signal())).rejects.toThrow();expect(await readdir(f.root)).not.toContain(CHECKPOINT_FILE);
});
test('checkpoint tamper/byte-identical replacement fails reread; no existing journal or legacy record is edited',async()=>{
  const f=await legacyFixture();await prepareInitialCheckpoint(f.root,f.trust,{guard:f.guard,observeInitial:async()=>f.boot()},signal());
  const file=path.join(f.root,CHECKPOINT_FILE),bytes=await readFile(file);await rename(file,file+'.kept');await writeFile(file,bytes,{flag:'wx'});
  await expect(readInitialCheckpoint(f.root,f.trust,f.guard,signal())).rejects.toThrow();
  expect(await readdir(f.root)).not.toContain('recovery-v1');expect(await readFile(path.join(f.root,'control','musicbrainz.lease'),'utf8')).toContain('token');
});
test('initial boot probe has no required previous record or fabricated restart evidence',async()=>{
  const f=await legacyFixture();let script='';
  const b=await windowsInitialBootProbe(async o=>{script=Buffer.from(o.args.at(-1)!,'base64').toString('utf16le');return {...normalProcess,stdout:JSON.stringify(f.boot()),stderr:''};},signal());
  expect(b.priorStartRecord).toBe(0);expect(script).toContain('$old=$start');expect(script).not.toContain('EventRecordID=null');
  expect(script).not.toMatch(/Restart-|Set-|Stop-|Remove-|Add-Type/);
});
