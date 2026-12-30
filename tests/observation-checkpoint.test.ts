import {expect,test} from 'vitest';import {readFile,writeFile,mkdir,readdir,lstat} from 'node:fs/promises';import path from 'node:path';
import {digest} from '../src/metadata/private-store.js';import {snapshot,bindInput,sourceNames,validationNames} from '../src/metadata/input.js';
import {scanLegacy,manifestPin,legacyRecoveryIds} from '../src/metadata/recovery-journal.js';
import {prepareObservationCheckpoint,readAfterObservationRestart,proveObservationRestart,proveObservedHour,windowsObservationSampler,OBSERVATION_CHECKPOINT,type ObservationSample,type ObservationPorts,type ObservationBinding} from '../src/metadata/observation-checkpoint.js';
import {validateBoot} from '../src/metadata/restart-proof.js';import {temp,normalProcess} from './helpers.js';import {inventedToc} from './metadata-helpers.js';
const signal=()=>new AbortController().signal,pin=(c:string)=>c.repeat(64);
function sample(next=false,delta=0):ObservationSample{
  // Historical wall clock intentionally cannot be ordered against the new boot. This is NOT a trial-boot attribution.
  const wall=(next?20010:1000000)+delta,up=(next?10:1000)+delta;
  return {boot:{bootMs:next?20000:1000,observedMs:wall,uptimeMs:up,startRecord:next?30:10,bootRecord:next?31:11,bootType:0,clockChanges:next?0:1,logComplete:true,priorStartRecord:next?10:0,priorStartMs:next?1000:0},
    clock:{instance:pin(next?'b':'a'),wallMs:wall,monoMs:100+delta,uptimeMs:up,lastClockChangeRecord:next?0:15}};
}
const known=()=>({notBeforeMs:0,retryAfterUntilMs:null,clock:'verified' as const,explicitBlock:false as const,knownInstructionsComplete:true as const});
async function setup(){
  const parent=await temp(),root=path.join(parent,'new-private-fixture'),source=path.join(parent,'source'),validation=path.join(parent,'validation');await mkdir(root);await mkdir(source);await mkdir(path.join(source,'track-01'));await mkdir(validation);
  const save=(dir:string,n:string,v:unknown)=>writeFile(path.join(dir,n),JSON.stringify(v)),hash=async (f:string)=>digest(await readFile(f)),toc=inventedToc(1);
  const audio=path.join(source,'track-01','01.flac');await writeFile(audio,Buffer.alloc(64)); // Invented bytes/history only; NOT a valid FLAC/decode claim.
  const tools=[path.join(parent,'fake-flac'),path.join(parent,'fake-metaflac')];for(const t of tools)await writeFile(t,'fake tool');
  await save(source,'request.json',{policy:'A',storageReadOffsetSamples:0,expectedToc:toc});await save(source,'inventory.json',[{path:'track-01/01.flac',bytes:64,sha256:await hash(audio)}]);
  await save(source,'tools.json',{flacSHA256:await hash(tools[0]!),metaflacSHA256:await hash(tools[1]!)});await save(source,'result.json',{status:'review-required'});
  const before={manifests:await Promise.all(sourceNames.map(n=>snapshot(path.join(source,n),signal()))),files:[await snapshot(audio,signal())],tools:await Promise.all(tools.map(t=>snapshot(t,signal())))};
  for(const n of ['offline-before.json','offline-after.json'])await save(validation,n,before);
  await save(validation,'offline-request.json',{inputJob:source,toc,storageReadOffsetSamples:0});
  await save(validation,'result.json',{kind:'offline-ar-v2',status:'review-required',calculationValid:true,external:{status:'not-run'},ctdb:'not-run',publicationImplemented:false,
    audio:[{track:1,decodeOk:true,md5Matches:true,sha256:await hash(audio),sampleRate:44100,bits:16,channels:2,declaredSamples:44100,decodedSamples:44100,pcmMD5:'0'.repeat(32),streamInfoMD5:'0'.repeat(32),errors:[]}]});
  const requestFile=path.join(root,'bound.json');await save(root,'bound.json',{version:1,toc,sourceJob:source,validationJob:validation,
    sourceManifests:Object.fromEntries(await Promise.all(sourceNames.map(async n=>[n,await hash(path.join(source,n))]))),validationManifests:Object.fromEntries(await Promise.all(validationNames.map(async n=>[n,await hash(path.join(validation,n))])))});
  const names=['controller','ended','approval','once','claim','lease','source','request','rate'] as const,roles={} as Record<typeof names[number],string>;
  for(const n of names){roles[n]=n==='request'?'bound.json':n+'.json';if(n!=='request')await save(root,roles[n],{fixtureOnly:true,role:n,clock:'unknown',wire:'unknown'});}
  const requestSHA256=await hash(requestFile),bound=await bindInput(requestFile,requestSHA256,signal()),manifest=await scanLegacy(root,roles,signal());
  const binding:ObservationBinding={manifest,requestFile,requestSHA256,sourceBindingPin:digest(JSON.stringify(bound.files))};let old=0,fresh=0;
  const ports:ObservationPorts={guard:async(selected,s)=>{s.throwIfAborted();if(selected!==root)throw Error('root');},
    observe:async(s,prior)=>{s.throwIfAborted();return prior===null?sample(false,old++*100):sample(true,fresh++*100);},owners:async()=>({otherOwners:false,pendingWrites:0})};
  return {root,source,audio,binding,ports,checkpoint:path.join(root,OBSERVATION_CHECKPOINT),capture:()=>prepareObservationCheckpoint(root,binding,ports,signal())};
}
test('new observation anchors old unknown/inventory; later full Restart and new hour never assert old trial boot/clock',async()=>{
  const f=await setup(),before=await Promise.all(f.binding.manifest.files.map(v=>readFile(path.join(f.root,v.file)))),cp=await f.capture();
  expect(cp.value).toMatchObject({historicalTrialBoot:'unknown',historicalClock:'unknown',executable:false});expect(()=>validateBoot(cp.value.last.boot)).toThrow();
  expect((await scanLegacy(f.root,f.binding.manifest.roles,signal(),false,true))).toEqual(f.binding.manifest);
  expect(legacyRecoveryIds(await scanLegacy(f.root,f.binding.manifest.roles,signal()))).toEqual(legacyRecoveryIds(f.binding.manifest));
  const result=await readAfterObservationRestart(f.root,f.binding,cp.checkpointSnapshot,f.ports,signal());
  expect(result.proof).toMatchObject({ownersBeforeObservationStopped:true,writesDurable:false,historicalTrialBoot:'unknown',historicalClock:'unknown',executable:false});
  const start=result.newClockAnchor,end=structuredClone(start);for(const k of ['wallMs','monoMs','uptimeMs'] as const)end.clock[k]+=3600000;end.boot.observedMs+=3600000;end.boot.uptimeMs+=3600000;
  expect(proveObservedHour(start,end,known())).toEqual({waitProven:true,unknownHeaderExpiryProven:false,executable:false});
  for(const [i,v] of f.binding.manifest.files.entries())expect(await readFile(path.join(f.root,v.file))).toEqual(before[i]);
  expect((await readdir(f.root)).filter(n=>!f.binding.manifest.files.some(v=>v.file===n))).toEqual([OBSERVATION_CHECKPOINT]);
});
test.each(['fast-startup','missing-log','clock-event','wall-jump','instance','source-change','inventory-change'])('capture rejects %s before checkpoint creation',async kind=>{
  const f=await setup(),observe=f.ports.observe;let calls=0;
  f.ports.observe=async(s,prior)=>{const b=await observe(s,prior);calls++;
    if(kind==='fast-startup')b.boot.bootType=1;if(kind==='missing-log')b.boot.logComplete=false;
    if(calls===2){if(kind==='clock-event')b.clock.lastClockChangeRecord++;if(kind==='wall-jump'){b.clock.wallMs+=1000;b.boot.observedMs+=1000;}if(kind==='instance')b.clock.instance=pin('f');
      if(kind==='source-change')await writeFile(f.audio,'changed fixture');if(kind==='inventory-change')await writeFile(path.join(f.root,'once.json'),'{}');}
    return b;};
  await expect(f.capture()).rejects.toThrow();await expect(lstat(f.checkpoint)).rejects.toMatchObject({code:'ENOENT'});
});
test.each(['fast-startup','same-boot','missing-log','wrong-prior','old-instance','changed-root-pin','changed-source-pin'])('Restart proof rejects %s',async kind=>{
  const f=await setup(),cp=await f.capture(),b=sample(true);let m=manifestPin(f.binding.manifest),s=f.binding.sourceBindingPin;
  if(kind==='fast-startup')b.boot.bootType=1;if(kind==='same-boot')Object.assign(b.boot,{startRecord:10,bootRecord:11});if(kind==='missing-log')b.boot.logComplete=false;if(kind==='wrong-prior')b.boot.priorStartRecord=9;if(kind==='old-instance')b.clock.instance=pin('a');if(kind==='changed-root-pin')m=pin('f');if(kind==='changed-source-pin')s=pin('f');
  expect(()=>proveObservationRestart(cp.value,b,m,s)).toThrow();
});
test.each(['partial','changed-checkpoint','wrong-reviewed-pin','new-owner','late-write'])('post-Restart read rejects %s and preserves occupied checkpoint',async kind=>{
  const f=await setup(),cp=await f.capture();if(kind==='partial')await writeFile(f.checkpoint,'{');if(kind==='changed-checkpoint')await writeFile(f.checkpoint,(await readFile(f.checkpoint,'utf8'))+' ');
  const expected=structuredClone(cp.checkpointSnapshot);if(kind==='wrong-reviewed-pin')expected.sha256=pin('f');
  if(kind==='new-owner'||kind==='late-write')f.ports.owners=async()=>{const v={otherOwners:false as const,pendingWrites:0 as const};Object.assign(v,kind==='new-owner'?{otherOwners:true}:{pendingWrites:1});return v;};
  await expect(readAfterObservationRestart(f.root,f.binding,expected,f.ports,signal())).rejects.toThrow();const retained=await readFile(f.checkpoint);
  await expect(f.capture()).rejects.toThrow();expect(await readFile(f.checkpoint)).toEqual(retained);
});
test('concurrent capture has one winner; cancelled post-create read keeps checkpoint and legacy files',async()=>{
  const f=await setup(),results=await Promise.allSettled([f.capture(),f.capture()]);expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const g=await setup(),c=new AbortController(),guard=g.ports.guard;g.ports.guard=async(root,s)=>{try{await lstat(g.checkpoint);c.abort('cancel');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}await guard(root,s);};
  await expect(prepareObservationCheckpoint(g.root,g.binding,g.ports,c.signal)).rejects.toThrow();expect((await lstat(g.checkpoint)).isFile()).toBe(true);
});
test.each(['hour-short','new-clock-event','clock-jump','new-instance','known-deadline','server-block','server-clock'])('new hour rejects %s',kind=>{
  const start=sample(true),end=sample(true,3600000),k=known();
  if(kind==='hour-short'){end.clock.monoMs--;end.clock.wallMs--;end.clock.uptimeMs--;end.boot.observedMs--;end.boot.uptimeMs--;}
  if(kind==='new-clock-event'){end.boot.clockChanges=1;end.clock.lastClockChangeRecord=40;}if(kind==='clock-jump'){end.clock.wallMs+=1000;end.boot.observedMs+=1000;}if(kind==='new-instance')end.clock.instance=pin('f');if(kind==='known-deadline')k.notBeforeMs=start.clock.wallMs+1;if(kind==='server-block')Object.assign(k,{explicitBlock:true});if(kind==='server-clock')Object.assign(k,{clock:'unknown'});
  expect(()=>proveObservedHour(start,end,k)).toThrow();
});
test('fixed Windows observer is runner-injected only, returns newly anchored identity with historical changes intact',async()=>{
  const s=sample(),calls:string[]=[];const observe=windowsObservationSampler(async o=>{expect(o.timeoutMs).toBe(30000);expect(o.isolateConsole).toBe(false);calls.push(Buffer.from(o.args.at(-1)!,'base64').toString('utf16le'));return {...normalProcess,stdout:JSON.stringify(s)};},pin('a'));
  expect(await observe(signal(),null)).toEqual(s);expect(calls[0]).toContain('Stopwatch');expect(calls[0]).toContain('$old=$start');expect(calls[0]).not.toMatch(/Set-|Restart-|https?:|Invoke-WebRequest|Add-Content/);
  const c=new AbortController();c.abort();await expect(observe(c.signal,null)).rejects.toThrow();expect(calls).toHaveLength(1);
});
test.each(['unclosed','oversized','wrong-prior','wrong-instance'])('native observer rejects %s without live requests',async kind=>{
  const s=sample(true);if(kind==='wrong-prior')s.boot.priorStartRecord=9;if(kind==='wrong-instance')s.clock.instance=pin('f');
  const observe=windowsObservationSampler(async()=>({...normalProcess,safeToReleaseLock:kind!=='unclosed',stdout:kind==='oversized'?' '.repeat(4097):JSON.stringify(s)}),pin('b'));
  await expect(observe(signal(),10)).rejects.toThrow();
});
