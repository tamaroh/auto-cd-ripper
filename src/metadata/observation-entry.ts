// Fixed bootstrap: Node built-ins only before checking every compiled JS pin. No default CLI invocation.
import {createReadStream} from 'node:fs';import {lstat,realpath,readdir} from 'node:fs/promises';import {createHash} from 'node:crypto';import path from 'node:path';import {pathToFileURL} from 'node:url';
import type {ObservationPlan,ObservationApproval,ObservationAction,ObservationSummary} from './observation-wrapper.js';
import type {EventEmitter} from 'node:events';
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
export const observationPlanPin=(p:ObservationPlan)=>sha(JSON.stringify(p));
async function hash(file:string,signal:AbortSignal,allowHardlinks=false){
    signal.throwIfAborted();if(!path.isAbsolute(file)||path.resolve(file)!==file||(await realpath(file)).toLowerCase()!==file.toLowerCase())throw Error('Code path');
    const a=await lstat(file,{bigint:true});if(!a.isFile()||a.isSymbolicLink()||!allowHardlinks&&a.nlink!==1n||a.size<=0n||a.size>200000000n)throw Error('Code file');
    const h=createHash('sha256');for await(const c of createReadStream(file,{signal}))h.update(c);
    const b=await lstat(file,{bigint:true});if(a.dev!==b.dev||a.ino!==b.ino||a.size!==b.size||a.mtimeNs!==b.mtimeNs||a.ctimeNs!==b.ctimeNs)throw Error('Code changed');return h.digest('hex');
}
/** Pinned system binaries may legitimately have NTFS hardlinks; canonical path/content/identity remain checked. */
export async function verifyObservationBinary(file:string,pin:string,signal:AbortSignal){if(await hash(file,signal,true)!==pin)throw Error('Runner pin');}
export async function verifyObservationCode(p:ObservationPlan,signal:AbortSignal){
  if(!path.isAbsolute(p.compiled.directory)||path.resolve(p.compiled.directory)!==p.compiled.directory||!p.compiled.files.length||p.compiled.files.length>128)throw Error('Compiled scope');
  const names=p.compiled.files.map(f=>f.relative);
  if(new Set(names).size!==names.length||names.some(n=>! /^[a-zA-Z0-9/_-]+\.js$/.test(n)||n.startsWith('/'))||!names.includes('metadata/observation-wrapper.js'))throw Error('Compiled set');
  const actual=(await readdir(p.compiled.directory,{recursive:true})).filter(n=>n.endsWith('.js')).map(n=>n.replaceAll('\\','/')).sort();
  if(JSON.stringify(actual)!==JSON.stringify([...names].sort()))throw Error('Unexpected compiled file');
  for(const f of p.compiled.files)if(await hash(path.join(p.compiled.directory,f.relative),signal)!==f.sha256)throw Error('Compiled pin');
  await verifyObservationBinary(p.runner.file,p.runner.sha256,signal);await verifyObservationBinary(p.powershell.file,p.powershell.sha256,signal);
}
type Loader=(url:string)=>Promise<{runObservationPhase:(action:ObservationAction,p:ObservationPlan,a:ObservationApproval,s:AbortSignal)=>Promise<ObservationSummary>}>;
/** Future private launcher supplies one reviewed constant plan/approval. No path/env/CLI selection or live default. */
export async function fixedObservationEntry(action:ObservationAction,plan:ObservationPlan,approval:ObservationApproval,load?:Loader,events:Pick<EventEmitter,'on'|'off'>=process,parent?:AbortSignal):Promise<ObservationSummary>{
  const failed:ObservationSummary={status:'failed',phase:action==='verify'?'verify':'capture',stage:'code',checkpoint:'not-started',receipt:'not-started',sourceUnchanged:null,afterRestartMatched:false,hourWaitProven:false,queryAllowed:false};
  const c=new AbortController(),timer=setTimeout(()=>c.abort('deadline'),120000),cancel=()=>c.abort('cancel');events.on('SIGINT',cancel);
  const upstream=()=>c.abort(parent?.reason??'cancel');parent?.addEventListener('abort',upstream,{once:true});if(parent?.aborted)upstream();
  try{
    const p=structuredClone(plan),a=structuredClone(approval);
    if(!['capture','verify'].includes(action)||p.version!==1||! /^[a-f0-9]{32}$/.test(p.id)||a.planSHA256!==observationPlanPin(p)||a.scope!=='observation-checkpoint-and-postrestart-read'||a.userApproved!==true||a.reviewed!==true||p.cooperativeScopeReviewed!==true)throw Error('Fixed approval required');
    await verifyObservationCode(p,c.signal);
    const module=load?await load(pathToFileURL(path.join(p.compiled.directory,'metadata/observation-wrapper.js')).href):await import(pathToFileURL(path.join(p.compiled.directory,'metadata/observation-wrapper.js')).href);
    return await module.runObservationPhase(action,p,a,c.signal);
  }catch{return {...failed,status:c.signal.aborted?'stopped':'failed'};}finally{clearTimeout(timer);events.off('SIGINT',cancel);parent?.removeEventListener('abort',upstream);}
}
