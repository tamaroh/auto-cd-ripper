import {readFile,lstat,open,readdir} from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {digest,plain} from './private-store.js';import {snapshot,assertUnchanged,type FileSnapshot,type MetadataInput} from './input.js';import {hashFile} from '../verification.js';
import {strictJson} from './http.js';import {importLegacy,type LegacyTrust,type ReadOnlyRootGuard} from './legacy-checkpoint.js';
import {manifestPin,type LegacyManifest} from './recovery-journal.js';import {rootEvidence,windowsRootProbe,windowsFileProbe} from './root-policy.js';
import {prepareObservationCheckpoint,readAfterObservationRestart,windowsObservationSampler,OBSERVATION_CHECKPOINT,type ObservationPorts,type ObservationBinding} from './observation-checkpoint.js';
import {probeObservationOwners} from './observation-owners.js';import {observationPlanPin,verifyObservationCode,verifyObservationBinary} from './observation-entry.js';import {runProcess,type ProcessRunner} from '../process.js';
export const OBSERVATION_RECEIPT='observation-checkpoint-receipt-v1.json';
export type ObservationAction='capture'|'verify';
export interface ObservationPlan {version:1;id:string;pointerFile:string;pointerSHA256:string;trust:LegacyTrust;legacyManifestPin:string;sourceBindingPin:string;
  runner:{file:string;sha256:string};powershell:{file:string;sha256:string};compiled:{directory:string;files:{relative:string;sha256:string}[]};ownerScripts:string[];cooperativeScopeReviewed:true}
export interface ObservationApproval {planSHA256:string;scope:'observation-checkpoint-and-postrestart-read';userApproved:true;reviewed:true}
export interface ObservationSummary {status:string;phase:ObservationAction;stage:string;checkpoint:'not-started'|'complete'|'possible-partial';receipt:'not-started'|'complete'|'reserved-partial';sourceUnchanged:boolean|null;afterRestartMatched:boolean;hourWaitProven:false;queryAllowed:false}
interface LegacyView {manifest:LegacyManifest;bound:MetadataInput}
export interface ObservationWrapperPorts {
  guard:ReadOnlyRootGuard;fileGuard:(file:string,signal:AbortSignal)=>Promise<void>;
  inspectLegacy:(root:string,trust:LegacyTrust,signal:AbortSignal,artifacts:boolean)=>Promise<LegacyView>;
  observe:ObservationPorts['observe'];owners:(files:string[],signal:AbortSignal)=>ReturnType<ObservationPorts['owners']>;
}
interface TreeFile {file:string;kind:'file'|'directory';sha256:string;device:string;inode:string;bytes:number;modified:string;changed:string}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
async function step<T>(signal:AbortSignal,work:()=>Promise<T>):Promise<T>{
  signal.throwIfAborted();let cancel=()=>{};const stopped=new Promise<never>((_,reject)=>{cancel=()=>reject(Error('Fixed observation cancelled'));signal.addEventListener('abort',cancel,{once:true});});
  try{const v=await Promise.race([work(),stopped]);signal.throwIfAborted();return v;}finally{signal.removeEventListener('abort',cancel);}
}
async function trees(input:MetadataInput,signal:AbortSignal){
  const result:TreeFile[]=[];
  async function walk(file:string,depth:number):Promise<void>{
    signal.throwIfAborted();if(depth>6||result.length>=256)throw Error('Related inventory limit');await plain(file);const a=await lstat(file,{bigint:true});
    if(!a.isFile()&&!a.isDirectory()||a.size>1000000000n)throw Error('Related inventory type');
    const hash=a.isFile()?await hashFile(file,signal):'',b=await lstat(file,{bigint:true});
    if(a.dev!==b.dev||a.ino!==b.ino||a.size!==b.size||a.mtimeNs!==b.mtimeNs||a.ctimeNs!==b.ctimeNs)throw Error('Related inventory changed');
    result.push({file,kind:a.isFile()?'file':'directory',sha256:hash,device:String(b.dev),inode:String(b.ino),bytes:Number(b.size),modified:String(b.mtimeNs),changed:String(b.ctimeNs)});
    if(a.isDirectory())for(const n of (await readdir(file)).sort())await walk(path.join(file,n),depth+1);
  }
  await walk(input.source,0);await walk(input.validation,0);return result;
}
const identity=(s:Awaited<ReturnType<typeof lstat>>)=>({device:String(s.dev),inode:String(s.ino),birth:String(s.birthtimeMs)});
async function json(file:string,signal:AbortSignal){
  const a=await snapshot(file,signal);if(a.bytes>262144)throw Error('Wrapper record size');const bytes=await readFile(file,{signal}),value=strictJson(bytes);
  if(digest(bytes)!==a.sha256||!same(a,await snapshot(file,signal)))throw Error('Wrapper record changed');return {value,snapshot:a,bytes};
}
/** Native ports are fixed and guarded; tests explicitly replace them. Factory construction sends/queries nothing. */
export function nativeObservationPorts(p:ObservationPlan,root:string,runner:ProcessRunner=runProcess):ObservationWrapperPorts {
  if(p.runner.file.toLowerCase()!==process.execPath.toLowerCase()||p.powershell.file.toLowerCase()!=='c:\\windows\\system32\\windowspowershell\\v1.0\\powershell.exe'||path.dirname(root).toLowerCase()!==path.resolve(process.env.LOCALAPPDATA??'').toLowerCase()||!/^auto-cd-ripper-private-[a-f0-9]{32}$/.test(path.basename(root)))throw Error('Native fixed scope');
  const guarded:ProcessRunner=async o=>{
    if(o.executable.toLowerCase()!==p.powershell.file.toLowerCase()||o.stdoutFile||o.stderrFile||o.onStdout||o.args.length!==5||!same(o.args.slice(0,4),['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand']))throw Error('Only fixed inspection runner');
    await verifyObservationBinary(p.powershell.file,p.powershell.sha256,o.signal??new AbortController().signal);
    return runner({...o,timeoutMs:Math.min(o.timeoutMs,30000),isolateConsole:false});
  };
  const guard:ReadOnlyRootGuard=async(selected,s)=>{if(selected!==root)throw Error('Different root');await verifyObservationCode(p,s);rootEvidence(await windowsRootProbe(guarded)(root,s));};
  return {guard,fileGuard:async(f,s)=>{rootEvidence(await windowsFileProbe(guarded)(f,s));},
    inspectLegacy:(r,t,s,artifacts)=>importLegacy(r,t,guard,s,false,artifacts),observe:windowsObservationSampler(guarded,digest(randomUUID())),
    owners:(files,s)=>probeObservationOwners(guarded,p.powershell.file,{node:p.runner.file,scripts:p.ownerScripts,files,selfPid:process.pid},s)};
}
/** Fixed private phase only; ordinary CLI does not import/connect this function. No HTTP or restart capability. */
export async function runObservationPhase(action:ObservationAction,plan:ObservationPlan,approval:ObservationApproval,parent:AbortSignal,ports?:ObservationWrapperPorts):Promise<ObservationSummary>{
  const out:ObservationSummary={status:'failed',phase:action==='verify'?'verify':'capture',stage:'fixed-plan',checkpoint:'not-started',receipt:'not-started',sourceUnchanged:null,afterRestartMatched:false,hourWaitProven:false,queryAllowed:false};
  const signal=AbortSignal.any([parent,AbortSignal.timeout(120000)]),p=structuredClone(plan),a=structuredClone(approval);let handle:Awaited<ReturnType<typeof open>>|undefined;
  try{
    if(!['capture','verify'].includes(action)||a.planSHA256!==observationPlanPin(p)||a.scope!=='observation-checkpoint-and-postrestart-read'||a.userApproved!==true||a.reviewed!==true||p.cooperativeScopeReviewed!==true||!p.ownerScripts.length||p.ownerScripts.length>16||[p.runner.file,...p.ownerScripts].some(s=>!path.isAbsolute(s)||/[%'_\[\]\r\n]/.test(s)))throw Error('Fixed phase approval');
    await verifyObservationCode(p,signal);const pointer=await json(p.pointerFile,signal);
    if(pointer.snapshot.sha256!==p.pointerSHA256)throw Error('Pointer pin');const v=pointer.value as Record<string,unknown>;
    if(v.ready!==true||v.trialState!=='consumed-recovery'||v.automaticRetry!==false||typeof v.root!=='string')throw Error('Lookup pointer scope');
    const root=await plain(v.root),raw=ports??nativeObservationPorts(p,root),receiptFile=path.join(root,OBSERVATION_RECEIPT);
    const io:ObservationWrapperPorts={guard:(r,s)=>step(s,()=>raw.guard(r,s)),fileGuard:(f,s)=>step(s,()=>raw.fileGuard(f,s)),inspectLegacy:(r,t,s,a)=>step(s,()=>raw.inspectLegacy(r,t,s,a)),observe:(s,p)=>step(s,()=>raw.observe(s,p)),owners:(f,s)=>step(s,()=>raw.owners(f,s))};
    await io.guard(root,signal); // Existing workspace pointer is pinned as a locator, not granted a new ACL.
    const existing=await readdir(root);if(action==='capture'&&(existing.includes(OBSERVATION_CHECKPOINT)||existing.includes(OBSERVATION_RECEIPT)))throw Error('Occupied observation slot');
    out.stage='legacy-binding';const legacy=await io.inspectLegacy(root,p.trust,signal,action==='verify');
    if(manifestPin(legacy.manifest)!==p.legacyManifestPin||digest(JSON.stringify(legacy.bound.files))!==p.sourceBindingPin)throw Error('Legacy/source pin');
    const binding:ObservationBinding={manifest:legacy.manifest,requestFile:legacy.bound.files[0]!.file,requestSHA256:p.trust.requestSHA256,sourceBindingPin:p.sourceBindingPin};
    const before=await trees(legacy.bound,signal);
    const targets=()=>[...new Set([...binding.manifest.files.map(f=>path.join(root,f.file)),...before.filter(f=>f.kind==='file').map(f=>f.file),path.join(root,OBSERVATION_CHECKPOINT),receiptFile])].sort();
    if(targets().length>256)throw Error('Fixed owner target limit');
    const observed:ObservationPorts={guard:io.guard,observe:io.observe,owners:s=>io.owners(targets(),s)};
    if(action==='capture'){
      out.stage='receipt-reservation';handle=await open(receiptFile,'wx',0o600);out.receipt='reserved-partial';await io.fileGuard(receiptFile,signal);
      out.stage='checkpoint';out.checkpoint='possible-partial';const made=await prepareObservationCheckpoint(root,binding,observed,signal);out.checkpoint='complete';await io.fileGuard(path.join(root,OBSERVATION_CHECKPOINT),signal);
      if(!same(before,await trees(legacy.bound,signal)))throw Error('Source tree changed');await io.guard(root,signal);
      const payload={version:1,kind:'fixed-observation-context',planSHA256:a.planSHA256,approval:a,binding,pointer: pointer.snapshot,sourceTree:before,checkpointSnapshot:made.checkpointSnapshot,executable:false};
      const record={version:1,kind:'private-observation-receipt',executable:false,identity:identity(await handle.stat()),payload,payloadSHA256:digest(JSON.stringify(payload))};
      const text=JSON.stringify(record)+'\n';if(Buffer.byteLength(text)>262144)throw Error('Receipt size');signal.throwIfAborted();await handle.writeFile(text);await handle.sync();await handle.close();handle=undefined;
      const saved=await json(receiptFile,signal);if(!same(saved.value,record)||saved.bytes.toString('utf8')!==text)throw Error('Receipt reread');out.receipt='complete';
    }else{
      out.stage='receipt-readonly';await io.fileGuard(receiptFile,signal);const saved=await json(receiptFile,signal),r=saved.value as {version:number;kind:string;executable:boolean;identity:unknown;payload:{version:number;kind:string;planSHA256:string;approval:ObservationApproval;binding:ObservationBinding;pointer:FileSnapshot;sourceTree:TreeFile[];checkpointSnapshot:FileSnapshot;executable:boolean};payloadSHA256:string};
      if(!r||!same(Object.keys(r).sort(),['version','kind','executable','identity','payload','payloadSHA256'].sort())||r.version!==1||r.kind!=='private-observation-receipt'||r.executable!==false||!same(r.identity,identity(await lstat(receiptFile)))||r.payloadSHA256!==digest(JSON.stringify(r.payload))||saved.bytes.toString('utf8')!==JSON.stringify(r)+'\n')throw Error('Receipt identity/checksum/canonical bytes');
      const expected={version:1,kind:'fixed-observation-context',planSHA256:a.planSHA256,approval:a,binding,pointer:pointer.snapshot,sourceTree:before,checkpointSnapshot:r.payload.checkpointSnapshot,executable:false};
      if(!same(r.payload,expected))throw Error('Restart context changed');out.receipt='complete';out.checkpoint='complete';out.stage='restart-owners';
      await readAfterObservationRestart(root,binding,r.payload.checkpointSnapshot,observed,signal);if(!same(saved.snapshot,await snapshot(receiptFile,signal)))throw Error('Receipt changed');
    }
    out.stage='final-preservation';await assertUnchanged(legacy.bound,signal);if(!same(before,await trees(legacy.bound,signal)))throw Error('Related tree changed');
    const final=await io.inspectLegacy(root,p.trust,signal,true);if(!same(final.manifest,legacy.manifest)||!same(final.bound.files,legacy.bound.files)||!same(pointer.snapshot,await snapshot(p.pointerFile,signal)))throw Error('Original records changed');
    await io.guard(root,signal);await io.fileGuard(receiptFile,signal);await verifyObservationCode(p,signal);signal.throwIfAborted();out.sourceUnchanged=true;out.afterRestartMatched=action==='verify';out.status=action==='capture'?'checkpoint-prepared':'restart-verified';out.stage='complete';
  }catch{out.status=signal.aborted?'stopped':'failed';}finally{await handle?.close();}return out;
}
