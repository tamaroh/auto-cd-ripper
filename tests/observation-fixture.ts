import {readFile,writeFile,mkdir} from 'node:fs/promises';import path from 'node:path';
import {digest} from '../src/metadata/private-store.js';import {snapshot,bindInput,sourceNames,validationNames} from '../src/metadata/input.js';import {scanLegacy} from '../src/metadata/recovery-journal.js';import {prepareObservationCheckpoint,OBSERVATION_CHECKPOINT,type ObservationSample,type ObservationPorts,type ObservationBinding} from '../src/metadata/observation-checkpoint.js';import {temp} from './helpers.js';import {inventedToc} from './metadata-helpers.js';
const signal=()=>new AbortController().signal,pin=(c:string)=>c.repeat(64);
export function sample(next=false,delta=0):ObservationSample{
  // Historical wall clock intentionally cannot be ordered against the new boot. This is NOT a trial-boot attribution.
  const wall=(next?20010:1000000)+delta,up=(next?10:1000)+delta;
  return {boot:{bootMs:next?20000:1000,observedMs:wall,uptimeMs:up,startRecord:next?30:10,bootRecord:next?31:11,bootType:0,clockChanges:next?0:1,logComplete:true,priorStartRecord:next?10:0,priorStartMs:next?1000:0},
    clock:{instance:pin(next?'b':'a'),wallMs:wall,monoMs:100+delta,uptimeMs:up,lastClockChangeRecord:next?0:15}};
}
export async function setup(){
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
