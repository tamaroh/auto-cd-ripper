import {lstat,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import type {EventEmitter} from 'node:events';
import {DedicatedRoot,windowsRootProbe,windowsFileProbe,rootEvidence,type RootProbe} from './root-policy.js';
import {snapshot,object,isHash} from './input.js';
import {digest,plain,writeNew} from './private-store.js';
import {strictJson,canonical,type MbTransport} from './http.js';
import {discIdentity} from './discid.js';
import type {Toc} from '../model.js';
import {metadataMain} from './command.js';
import {prepareMetadataMain} from './prepare.js';

const scope='musicbrainz-same-disc-once',approval='user-A-2026-12-30-0848JST';
export function boundedGetTrial(transport:MbTransport):MbTransport{
  let attempts=0;
  return async(plan,signal,observe)=>{
    const fixed=canonical(plan);signal.throwIfAborted();
    if(++attempts>2)throw new Error('Approved GET budget exceeded');
    return transport(fixed,signal,observe);
  };
}
export interface AuthorizedPorts {
  rootFactory?:(root:string)=>DedicatedRoot;
  fileProbe?:RootProbe;
  transportFactory?:()=>MbTransport;
  output?:(line:string)=>void;
  signal?:AbortSignal;
}
function nativeRoot(root:string):DedicatedRoot {
  const local=process.env.LOCALAPPDATA;
  if(!local||path.dirname(root).toLowerCase()!==path.resolve(local).toLowerCase()||!/^auto-cd-ripper-private-[a-f0-9]{32}$/.test(path.basename(root)))
    throw new Error('Approved LocalAppData root required');
  return new DedicatedRoot(root,windowsRootProbe());
}
function flags(args:string[]):{file:string;pin:string}{
  const f=new Map<string,string>();
  for(let i=0;i<args.length;i+=2){const k=args[i],v=args[i+1];
    if(!k||!['--settings','--settings-sha256'].includes(k)||!v||v.startsWith('--')||f.has(k))throw new Error('Explicit private settings required');f.set(k,v);
  }
  const file=f.get('--settings'),pin=f.get('--settings-sha256');
  if(f.size!==2||!file||!path.isAbsolute(file)||path.resolve(file)!==file||!isHash(pin))throw new Error('Private settings pin required');
  return {file,pin};
}
function schema(value:unknown,root:string,kind:'context'|'session'):Record<string,unknown>{
  const v=object(value),keys=kind==='context'?['sourceJob','validationJob']:['requestFile','requestSHA256','contextSHA256'];
  if(Object.keys(v).sort().join()!==['version','scope','root','maxGets','approval',...keys].sort().join()||
    v.version!==1||v.scope!==scope||v.root!==root||v.maxGets!==2||v.approval!==approval)throw new Error('Approved scope/settings mismatch');
  if(kind==='context'){
    if(typeof v.sourceJob!=='string'||typeof v.validationJob!=='string'||!path.isAbsolute(v.sourceJob)||!path.isAbsolute(v.validationJob))throw new Error('Explicit source/validation required');
  }else{
    if(!isHash(v.requestSHA256)||!isHash(v.contextSHA256)||typeof v.requestFile!=='string'||!path.isAbsolute(v.requestFile)||
      !/^metadata-[A-Za-z0-9]+[\\/]request\.json$/.test(path.relative(path.join(root,'requests'),v.requestFile)))throw new Error('Private prepared request required');
  }
  return v;
}
async function privateJson(file:string,pin:string|undefined,ports:AuthorizedPorts,signal:AbortSignal):Promise<{value:unknown;pin:string}>{
  await plain(file);const info=await lstat(file);
  if(!info.isFile()||info.size<=0||info.size>256*1024)throw new Error('Private settings type/size');
  rootEvidence(await (ports.fileProbe??windowsFileProbe())(file,signal));
  const before=await snapshot(file,signal);
  if(pin!==undefined&&before.sha256!==pin)throw new Error('Settings pin mismatch');
  const bytes=await readFile(file,{signal}),after=await snapshot(file,signal);
  if(digest(bytes)!==before.sha256||JSON.stringify(before)!==JSON.stringify(after))throw new Error('Private settings changed');
  signal.throwIfAborted();return {value:strictJson(bytes),pin:before.sha256};
}
async function authorizedMain(action:'prepare'|'run',args:string[],ports:AuthorizedPorts,signal:AbortSignal):Promise<number>{
  const output=ports.output??(line=>process.stdout.write(line+'\n'));
  const report=(status:string)=>output(JSON.stringify({kind:'metadata-authorized',action,status,external:'not-run',publicationImplemented:false}));
  try{
    const f=flags(args);
    if(!ports.rootFactory||!ports.fileProbe||action==='run'&&!ports.transportFactory){report('disabled-pending-offline-review');return 1;}
    const root=path.dirname(f.file),expected=action==='prepare'?'context.json':'session.json';
    if(path.basename(f.file)!==expected)throw new Error('Fixed settings filename required');
    await plain(root);const gate=(ports.rootFactory??nativeRoot)(root);await gate.verify(root,signal);
    const v=schema((await privateJson(f.file,f.pin,ports,signal)).value,root,action==='prepare'?'context':'session');
    if(action==='prepare'){
      return await prepareMetadataMain(['--source-job',v.sourceJob as string,'--validation-job',v.validationJob as string,'--private-root',root],{
        rootGate:gate,signal,output,
        onPrepared:async input=>{
          await gate.verify(root,signal);signal.throwIfAborted();
          await writeNew(path.join(root,'session.json'),{version:1,scope,root,maxGets:2,approval,
            requestFile:input.requestFile,requestSHA256:input.requestSHA256,contextSHA256:f.pin});
          signal.throwIfAborted();
        },
      });
    }
    // The user authorized the bounded trial, but reviewer release is a separate local workflow gate.
    let token;
    try{token=(await privateJson(path.join(root,'review-release.json'),undefined,ports,signal)).value;}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT'){signal.throwIfAborted();report('held-for-review');return 1;}throw error;}
    const t=object(token);
    if(Object.keys(t).sort().join()!==['version','scope','sessionSHA256','reviewed','maxGets'].sort().join()||t.version!==1||t.scope!==scope||
      t.sessionSHA256!==f.pin||t.reviewed!==true||t.maxGets!==2)throw new Error('Reviewer release mismatch');
    const context=schema((await privateJson(path.join(root,'context.json'),v.contextSHA256 as string,ports,signal)).value,root,'context');
    const request=object((await privateJson(v.requestFile as string,v.requestSHA256 as string,ports,signal)).value);
    if(request.sourceJob!==context.sourceJob||request.validationJob!==context.validationJob)throw new Error('Approved source selection changed');
    const prepDir=path.dirname(v.requestFile as string),names=await readdir(prepDir);
    if(names.sort().join()!==['root-policy.json','request.json','invocation.json','prepared.json','verified-input.json'].sort().join())throw new Error('Preparation incomplete/failed');
    const prepared=object((await privateJson(path.join(prepDir,'prepared.json'),undefined,ports,signal)).value);
    if(prepared.version!==1||prepared.status!=='prepared-private'||prepared.requestSHA256!==v.requestSHA256)throw new Error('Preparation receipt mismatch');
    const verified=(await privateJson(path.join(prepDir,'verified-input.json'),undefined,ports,signal)).value;
    if(!Array.isArray(verified)||verified.length!==9+discIdentity(request.toc as Toc).toc.tracks.length||
      object(verified[0]).file!==v.requestFile||object(verified[0]).sha256!==v.requestSHA256)throw new Error('Prepared verification evidence missing');
    await gate.verify(root,signal);signal.throwIfAborted();
    await writeNew(path.join(root,'run-once.json'),{version:1,scope,sessionSHA256:f.pin,maxGets:2});
    signal.throwIfAborted(); // Crash/cancel after this marker cannot automatically consume a second trial.
    const transport=ports.transportFactory!(); // Real CLI stays sealed during this offline review slice.
    return await metadataMain(['--request',v.requestFile as string,'--request-sha256',v.requestSHA256 as string,'--private-root',root],{
      rootGate:gate,signal,output,transport:boundedGetTrial(transport),
    });
  }catch{const stopped=signal.aborted&&signal.reason!=='deadline';report(stopped?'stopped':'failed');return stopped?3:1;}
}
/** Same SIGINT bridge used by the built CLI; no path/ID/raw error output. */
export async function authorizedMetadataEntry(action:'prepare'|'run',args:string[],ports:AuthorizedPorts={},events:Pick<EventEmitter,'on'|'off'>=process):Promise<number>{
  const controller=new AbortController(),cancel=()=>controller.abort('cancel');
  const parent=()=>controller.abort(ports.signal?.reason==='deadline'?'deadline':'cancel');
  ports.signal?.addEventListener('abort',parent,{once:true});if(ports.signal?.aborted)parent();
  const timer=setTimeout(()=>controller.abort('deadline'),120000);events.on('SIGINT',cancel);
  try{return await authorizedMain(action,args,ports,controller.signal);}
  finally{clearTimeout(timer);events.off('SIGINT',cancel);ports.signal?.removeEventListener('abort',parent);}
}
