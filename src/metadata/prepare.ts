import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {bindInput,assertUnchanged,snapshot,sourceNames,validationNames,object} from './input.js';
import {discIdentity} from './discid.js';
import type {Toc} from '../model.js';
import {strictJson} from './http.js';
import {MetadataJob,directory,digest,plain} from './private-store.js';
import type {DedicatedRoot} from './root-policy.js';

/** No HTTP capability. Normal CLI leaves rootGate absent and does not read any input. */
export async function prepareMetadataMain(args:string[],ports:{rootGate?:DedicatedRoot;output?:(line:string)=>void;signal?:AbortSignal;onPrepared?:(input:{requestFile:string;requestSHA256:string;root:string})=>Promise<void>}={}):Promise<number>{
  const output=ports.output??(line=>process.stdout.write(line+'\n'));
  if(!ports.rootGate){output('{"kind":"metadata-prepare","status":"disabled-pending-review"}');return 1;}
  const controller=new AbortController(),abort=()=>controller.abort(ports.signal?.reason==='deadline'?'deadline':'cancel');
  ports.signal?.addEventListener('abort',abort,{once:true});if(ports.signal?.aborted)abort();
  const timer=setTimeout(()=>controller.abort('deadline'),120000),signal=controller.signal;
  let job:MetadataJob|undefined;
  try{
    const flags=new Map<string,string>();
    for(let i=0;i<args.length;i+=2){const k=args[i],v=args[i+1];
      if(!k||!['--source-job','--validation-job','--private-root'].includes(k)||!v||!path.isAbsolute(v)||flags.has(k))throw new Error('Explicit local input paths required');
      flags.set(k,v);
    }
    if(flags.size!==3)throw new Error('Source/validation/private-root required');
    const source=await plain(flags.get('--source-job')!),validation=await plain(flags.get('--validation-job')!),root=flags.get('--private-root')!;
    for(const p of [source,validation]){const a=path.relative(p.toLowerCase(),root.toLowerCase()),b=path.relative(root.toLowerCase(),p.toLowerCase());
      if([a,b].some(r=>!r||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)))throw new Error('Separate dedicated root required');
    }
    const rootProof=await ports.rootGate.verify(root,signal);
    job=await MetadataJob.create(await directory(path.join(root,'requests')));
    await job.save('root-policy.json',rootProof);
    const sourceManifests:Record<string,string>={},validationManifests:Record<string,string>={};
    for(const n of sourceNames){const s=await snapshot(path.join(source,n),signal);if(s.bytes>256*1024)throw new Error('Manifest size limit');sourceManifests[n]=s.sha256;}
    for(const n of validationNames){const s=await snapshot(path.join(validation,n),signal);if(s.bytes>256*1024)throw new Error('Manifest size limit');validationManifests[n]=s.sha256;}
    const bytes=await readFile(path.join(source,'request.json'));
    if(digest(bytes)!==sourceManifests['request.json'])throw new Error('Source request changed');
    const toc=discIdentity(object(strictJson(bytes)).expectedToc as Toc).toc;
    await job.save('request.json',{version:1,toc,sourceJob:source,validationJob:validation,sourceManifests,validationManifests});
    const file=path.join(job.directory,'request.json'),pin=digest(await readFile(file));
    const bound=await bindInput(file,pin,signal);signal.throwIfAborted();
    await job.save('invocation.json',{args:['metadata','--request',file,'--request-sha256',pin,'--private-root',root],liveEnabled:false});
    await job.save('verified-input.json',bound.files);
    await ports.onPrepared?.({requestFile:file,requestSHA256:pin,root});
    await assertUnchanged(bound,signal);
    await job.save('prepared.json',{version:1,status:'prepared-private',requestSHA256:pin});
    signal.throwIfAborted();output('{"kind":"metadata-prepare","status":"prepared-private","liveEnabled":false}');return 2;
  }catch(error){
    try{await job?.save('failure.json',{status:'failed',message:String(error)});}catch{/* Keep partial preparation, never overwrite/delete. */}
    const stopped=signal.aborted&&signal.reason!=='deadline';
    output(JSON.stringify({kind:'metadata-prepare',status:stopped?'stopped':'failed'}));return stopped?3:1;
  }finally{clearTimeout(timer);ports.signal?.removeEventListener('abort',abort);}
}
