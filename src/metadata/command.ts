import path from 'node:path';
import {MusicBrainzCandidates} from './client.js';
import {RateGate,canonical,type MbTransport,type MbEvidence,type MbResponse,type MbRequest} from './http.js';
import {bindInput,assertUnchanged,isHash,type MetadataInput} from './input.js';
import {MetadataJob,MusicBrainzLease,directory,plain,writeNew,digest} from './private-store.js';
import type {DedicatedRoot} from './root-policy.js';
import {sealMetadataReceipt,readMetadataReceipt} from './receipt.js';

export interface MetadataCommandPorts {
  /** Test/review injection only. Production CLI never supplies a transport in this slice. */
  transport?: MbTransport;
  rootGate?: DedicatedRoot;
  output?: (line:string)=>void;
  signal?: AbortSignal;
  timeoutMs?: number;
}
function flags(args:string[]):{file:string;pin:string;root:string}{
  const flags=new Map<string,string>();
  for(let i=0;i<args.length;i+=2){const k=args[i],v=args[i+1];
    if(!k||!['--request','--request-sha256','--private-root'].includes(k)||!v||v.startsWith('--')||flags.has(k))throw new Error('Invalid metadata arguments');
    flags.set(k,v);
  }
  if(flags.size!==3||!isHash(flags.get('--request-sha256')))throw new Error('Explicit request hash and private root required');
  return {file:flags.get('--request')!,pin:flags.get('--request-sha256')!,root:flags.get('--private-root')!};
}
function nested(a:string,b:string):boolean {
  const relative=path.relative(a.toLowerCase(),b.toLowerCase());
  return !relative||!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative);
}
/** User entrypoint, but live I/O remains sealed: only tests/review callers can inject a transport. */
export async function metadataMain(args:string[],ports:MetadataCommandPorts={}):Promise<number>{
  const output=ports.output??(line=>process.stdout.write(line+'\n'));
  const summary=(status:string)=>output(JSON.stringify({kind:'metadata',status,external:'not-run',ctdb:'not-run',publicationImplemented:false}));
  if(!ports.transport||!ports.rootGate){summary('disabled-pending-review');return 1;}
  const timeout=ports.timeoutMs??120000;
  if(!Number.isInteger(timeout)||timeout<10||timeout>120000){summary('failed');return 1;}
  const controller=new AbortController(),abort=()=>controller.abort(ports.signal?.reason==='deadline'?'deadline':'cancel');
  ports.signal?.addEventListener('abort',abort,{once:true});if(ports.signal?.aborted)abort();
  const timer=setTimeout(()=>controller.abort('deadline'),timeout),signal=controller.signal;
  let job:MetadataJob|undefined,lease:MusicBrainzLease|undefined,retain=false,status='failed';
  let completionInput:MetadataInput|undefined;
  try{
    const request=flags(args);signal.throwIfAborted();
    // Reject overlap before writing even the dedicated control root.
    const input=await bindInput(request.file,request.pin,signal),root=path.resolve(request.root);
    completionInput=input;
    if(!path.isAbsolute(request.root)||[input.source,input.validation].some(p=>nested(p,root)||nested(root,p)))throw new Error('Separate private root required');
    const rootProof=await ports.rootGate.verify(root,signal);await plain(root);signal.throwIfAborted();
    job=await MetadataJob.create(await directory(path.join(root,'jobs')));
    await job.save('root-policy.json',rootProof);
    await job.save('request.json',{requestFile:request.file,requestSHA256:request.pin,source:input.source,validation:input.validation,
      toc:input.identity.toc,storageReadOffsetSamples:0,external:'not-run',ctdb:'not-run',publicationImplemented:false});
    lease=await MusicBrainzLease.acquire(await directory(path.join(root,'control')));
    await directory(path.join(root,'claims'));
    await writeNew(path.join(root,'claims',input.claim+'.json'),{jobDirectory:job.directory});
    await job.save('before.json',input.files);signal.throwIfAborted();
    let sequence=0,saving=false,evidenceFailed=false;
    const persisted=new Set<number>(),observed=new Set<number>();
    const saveResponse=async(e:MbEvidence,index:number)=>{
      await ports.rootGate!.verify(root,new AbortController().signal);
      await job!.save(`response-${index}.json`,{formatVersion:2,request:e.request,sent:e.sent,status:e.status,
        bodyBase64:Buffer.from(e.rawBody).toString('base64'),bytes:e.rawBody.length,sha256:digest(e.rawBody)});
      persisted.add(index);
    };
    const saveObservation=async(e:MbEvidence,index:number)=>{
      await job!.save(`observation-${index}.json`,structuredClone(e.observation));observed.add(index);
    };
    const preflight=async(plan:MbRequest,requestSignal:AbortSignal)=>{
      const fixed=canonical(plan);
      await job!.save(`intent-${++sequence}.json`,{request:fixed,at:new Date().toISOString()});
      await assertUnchanged(input,requestSignal);
      await lease!.reserve(requestSignal);
      await ports.rootGate!.verify(root,requestSignal);
      await assertUnchanged(input,requestSignal); // rate waiting must not make the earlier proof stale.
      requestSignal.throwIfAborted();
    };
    const postflight=async(response:MbResponse|undefined,localSignal:AbortSignal)=>{
      localSignal.throwIfAborted();
      let notBefore=Date.now()+1100;
      if(response?.status===429||response?.status===503){
        // Persist cooldown before releasing the shared lease. Invalid/missing values back off 60 s.
        const raw=Object.entries(response.headers).find(([k])=>k.toLowerCase()==='retry-after')?.[1];
        let milliseconds=60000;
        if(raw&&/^\d+$/.test(raw)){const n=Number(raw);milliseconds=Number.isSafeInteger(n)&&n<=1e9?n*1000:Number.MAX_SAFE_INTEGER/4;}
        else if(raw&&/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(raw)){
          const date=Date.parse(raw);if(Number.isFinite(date))milliseconds=Math.max(0,date-Date.now());
        }
        notBefore=Math.max(notBefore,Math.floor(Date.now()+milliseconds));
      }
      // Extend after the response: slow preparation/fsync must never consume the next process's gap.
      await lease!.cooldown(notBefore);
      localSignal.throwIfAborted();
    };
    const result=await new MusicBrainzCandidates(ports.transport,new RateGate(),async e=>{
      saving=true;
      try{await saveResponse(e,sequence);}catch(error){evidenceFailed=true;throw error;}finally{saving=false;}
    },{preflight,postflight,persistObservation:async e=>{
      saving=true;
      try{await saveObservation(e,sequence);}catch(error){evidenceFailed=true;throw error;}finally{saving=false;}
    }}).lookup(input.identity.toc,signal,5000);
    retain=result.ioUncertain||saving||evidenceFailed||result.evidence.some(e=>e.observation.transportStarted&&e.observation.postflight!=='complete');
    for(let i=0;i<result.evidence.length;i++){
      if(!persisted.has(i+1)&&!saving)await saveResponse(result.evidence[i]!,i+1);
      if(!observed.has(i+1)&&!saving)await saveObservation(result.evidence[i]!,i+1);
    }
    // Independent input/manifest hashes must still agree after all network/evidence awaits.
    await assertUnchanged(input,signal);await job.save('after.json',input.files);signal.throwIfAborted();
    await job.save('candidate.json',{resolution:result.resolution,ioUncertain:result.ioUncertain,provisional:true});
    signal.throwIfAborted();
    status=result.ioUncertain||result.resolution.status==='unavailable'?'failed':'review-required';
    await job.save('result.json',{kind:'metadata',status,candidateStatus:result.resolution.status,
      sourceUnchanged:true,external:'not-run',ctdb:'not-run',publicationImplemented:false});
    signal.throwIfAborted();
  }catch(error){
    status=signal.aborted&&signal.reason==='cancel'?'stopped':'failed';
    // Failure marker overrides any provisional candidate/result; never remove partial evidence.
    try{await job?.save('failure.json',{status,candidateAccepted:false,message:String(error),publicationImplemented:false});}
    catch{retain=true;}
  }finally{
    if(lease){
      if(retain){try{await job?.save('recovery-required.json',{status:'recovery-required',leaseRetained:true});}catch{/* Keep lease regardless of evidence write failure. */}}
      else {try{await lease.release();}catch{
        retain=true;status='failed';
        try{await job?.save('recovery-required.json',{status:'recovery-required',leaseRetained:true});}catch{/* Existing lease/claim still prohibit replay. */}
      }}
    }
  }
  // A provisional result is not a completion receipt. Any failure marker overrides both.
  if(status==='review-required'&&!retain&&job){
    try{
      signal.throwIfAborted();await assertUnchanged(completionInput!,signal);
      await job.save('completed.json',await sealMetadataReceipt(job.directory));signal.throwIfAborted();
      await readMetadataReceipt(job.directory);signal.throwIfAborted();
    }catch{
      status=signal.aborted&&signal.reason==='cancel'?'stopped':'failed';
      try{await job.save('failure.json',{status,candidateAccepted:false});}catch{status='failed';}
    }
  }
  clearTimeout(timer);ports.signal?.removeEventListener('abort',abort);
  if(retain)status='failed';
  summary(status);
  return status==='review-required'?2:status==='stopped'?3:1;
}
