import {createReadStream} from 'node:fs';
import {open,lstat,mkdir,writeFile,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {plain,writeNew} from '../metadata/private-store.js';
import {snapshot,type FileSnapshot} from '../metadata/input.js';
import type {DedicatedRoot} from '../metadata/root-policy.js';
import {verifyFlac,type FlacTools} from '../verification.js';
import type {ProcessRunner,RunOptions} from '../process.js';
import type {AudioCheck} from '../model.js';
import {planTags,tagText,checkReadback,type TagSelection} from './plan.js';
import {planManualTags,type ManualSelection} from './manual-record.js';

export interface CopyTagStorage {
  policy:'A';storageReadOffsetSamples:0;external:'not-run';ctdb:'not-run';
  privateRoot:string;jobName:string;sources:{track:number;file:string;sha256:string}[];
  tools:FlacTools;toolPins:{file:string;sha256:string}[];
}
export type CopyTagRequest=CopyTagStorage&(TagSelection|ManualSelection);
export interface CopyTagPorts {rootGate:DedicatedRoot;runner:ProcessRunner;signal?:AbortSignal;copy?:(source:string,destination:string,signal:AbortSignal)=>Promise<void>;manualRecordGuard?:(signal:AbortSignal)=>Promise<void>;privatePathGuard?:(file:string,isFile:boolean,signal:AbortSignal)=>Promise<void>}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const nested=(parent:string,child:string)=>{const r=path.relative(parent.toLowerCase(),child.toLowerCase());return !r||!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r);};
function healthy(a:AudioCheck,track:number,samples:number):void {
  if(a.track!==track||!a.decodeOk||!a.md5Matches||a.errors.length||a.sampleRate!==44100||a.bits!==16||a.channels!==2||
    a.declaredSamples!==samples||a.decodedSamples!==samples||!a.pcmMD5||a.pcmMD5!==a.streamInfoMD5)throw Error('Independent PCM/TOC validation failed');
}
/** Exclusive create, no cleanup/unlink: read/write/cancel failure deliberately retains partial output. */
export async function copyExclusive(source:string,destination:string,signal:AbortSignal):Promise<void> {
  signal.throwIfAborted();const handle=await open(destination,'wx',0o600);let position=0;
  try{
    for await(const chunk of createReadStream(source,{signal})){
      const bytes=chunk as Buffer;let offset=0;
      while(offset<bytes.length){
        signal.throwIfAborted();const written=await handle.write(bytes,offset,bytes.length-offset,position);
        if(written.bytesWritten<=0)throw Error('Copy write made no progress');offset+=written.bytesWritten;position+=written.bytesWritten;
      }
    }
    signal.throwIfAborted();await handle.sync();signal.throwIfAborted();
  }finally{await handle.close();}
}
/** Fixture-injected slice only. Normal CLI supplies no ports and cannot read private inputs. */
export async function tagCopies(request:CopyTagRequest,ports?:CopyTagPorts):Promise<{status:string;tracks:number;publicationImplemented:false}> {
  const report=(status:string,tracks=0)=>({status,tracks,publicationImplemented:false as const});
  if(!ports)return report('disabled-pending-review');
  const c=new AbortController(),abort=()=>c.abort(ports.signal?.reason??'cancel');
  ports.signal?.addEventListener('abort',abort,{once:true});if(ports.signal?.aborted)abort();
  const timer=setTimeout(()=>c.abort('deadline'),120000),signal=c.signal;
  let job:string|undefined,ownedJob=false,uncertain=false;
  try{
    const r=structuredClone(request),manual='manual' in r;
    if(manual&&('lookup' in r||'release' in r||'adopt' in r))throw Error('Manual/lookup provenance cannot be mixed');
    if(manual&&!ports.manualRecordGuard)throw Error('Pinned manual record guard required');
    const guardRecord=async()=>{signal.throwIfAborted();if(manual)await ports.manualRecordGuard!(signal);signal.throwIfAborted();};
    const plan=manual?planManualTags(r,r.sources):planTags(r);signal.throwIfAborted();
    const metadata=manual?{provenance:'manual-review',recordSHA256:r.manual.recordSHA256,userConfirmed:true,musicBrainz:'not-run'}:{provenance:'exact-discid-candidate'};
    if(r.policy!=='A'||r.storageReadOffsetSamples!==0||r.external!=='not-run'||r.ctdb!=='not-run'||!/^tag-fixture-[a-f0-9]{32}$/.test(r.jobName))throw Error('Unsupported tagging scope');
    await guardRecord();
    if(r.sources.length!==plan.length||new Set(r.sources.map(s=>path.resolve(s.file).normalize('NFC').toUpperCase())).size!==plan.length||
      r.sources.some((s,i)=>s.track!==i+1||!path.isAbsolute(s.file)||!s.file.endsWith('.flac')||nested(path.dirname(s.file),r.privateRoot)||nested(r.privateRoot,s.file)))throw Error('Source/order/staging overlap');
    if(process.platform==='win32'&&path.dirname(r.tools.flac).toLowerCase()!==path.dirname(r.tools.metaflac).toLowerCase())throw Error('Use the single verified FLAC runtime directory');
    const required=[r.tools.flac,r.tools.metaflac,...(process.platform==='win32'?[path.join(path.dirname(r.tools.metaflac),'libFLAC.dll')]:[])];
    if(r.toolPins.length!==required.length||new Set(r.toolPins.map(p=>p.file)).size!==required.length||required.some(f=>!path.isAbsolute(f)||!r.toolPins.some(p=>p.file===f)))throw Error('Explicit tool/runtime pins required');
    const tools:FileSnapshot[]=[];
    for(const t of r.toolPins){const current=await snapshot(t.file,signal);if(current.sha256!==t.sha256)throw Error('Tool pin mismatch');tools.push(current);}
    const root=await plain(r.privateRoot);await ports.rootGate.verify(root,signal);
    const parent=path.join(root,'tagging');await mkdir(parent,{recursive:true,mode:0o700});await plain(parent);
    job=path.join(parent,r.jobName);if(job.length+Math.max(40,...plan.map(p=>p.outputName.length+7))>250)throw Error('Tag staging path exceeds conservative Windows limit');
    await mkdir(job,{mode:0o700});ownedJob=true;await plain(job); // Existing/partial jobs are retained and never adopted.
    const privacy=async(file:string,isFile=false)=>{signal.throwIfAborted();await ports.privatePathGuard?.(file,isFile,signal);signal.throwIfAborted();};
    await privacy(parent);await privacy(job);
    const save=(name:string,value:unknown)=>writeNew(path.join(job!,name),value);
    await save('request.json',r);await save('plan.json',plan);await save('metadata-provenance.json',metadata);
    const run:ProcessRunner=async(options:RunOptions)=>{
      signal.throwIfAborted();if(uncertain)throw Error('Unknown process state; no further native calls');
      await ports.rootGate.verify(root,signal);await plain(job!);
      for(const t of tools)if(!same(await snapshot(t.file,signal),t))throw Error('Tool/runtime changed');
      await guardRecord();
      try{const result=await ports.runner({...options,cwd:job!,signal,timeoutMs:Math.min(options.timeoutMs,30000)});if(!result.safeToReleaseLock)uncertain=true;return result;}
      catch(e){uncertain=true;throw e;}
    };
    const before:FileSnapshot[]=[],checks:AudioCheck[]=[];
    for(const [i,s] of r.sources.entries()){
      signal.throwIfAborted();const first=await snapshot(s.file,signal);if(first.sha256!==s.sha256)throw Error('Source pin mismatch');
      try{await lstat(s.file+'.temp');throw Error('Partial companion present');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
      const logs=path.join(job,`before-${i+1}`);await mkdir(logs);await privacy(logs);
      const a=await verifyFlac(r.tools,s.file,s.track,logs,signal,run);healthy(a,s.track,plan[i]!.expectedSamples);
      if(!same(first,await snapshot(s.file,signal)))throw Error('Source changed before copy');before.push(first);checks.push(a);
    }
    await save('before.json',{sources:before,audio:checks,tools});
    const audio=path.join(job,'audio');await mkdir(audio);await privacy(audio);const outputs:FileSnapshot[]=[];
    for(const [i,p] of plan.entries()){
      signal.throwIfAborted();const source=r.sources[i]!,destination=path.join(audio,p.outputName);
      await plain(audio);if(!same(before[i],await snapshot(source.file,signal)))throw Error('Source changed at copy boundary');
      await (ports.copy??copyExclusive)(source.file,destination,signal);await plain(destination);await privacy(destination,true);
      if((await snapshot(destination,signal)).sha256!==before[i]!.sha256||!same(before[i],await snapshot(source.file,signal)))throw Error('Copy/source integrity mismatch');
      const tags=path.join(job,`tags-${i+1}.txt`);await writeFile(tags,tagText(p.tags),{encoding:'utf8',flag:'wx',mode:0o600});await privacy(tags,true);
      const edit=await run({executable:r.tools.metaflac,args:['--no-utf8-convert','--remove-all-tags','--import-tags-from='+tags,destination],timeoutMs:30000,
        stdoutFile:path.join(job,`edit-${i+1}.stdout.log`),stderrFile:path.join(job,`edit-${i+1}.stderr.log`)});
      if(edit.code!==0||edit.termination!=='none'||edit.error||!edit.safeToReleaseLock||edit.processState!=='exited'||edit.stderr.trim()||edit.stdout.trim())throw Error('Tag edit did not finish cleanly');
      await plain(destination);const tagged=await snapshot(destination,signal);
      const read=await run({executable:r.tools.metaflac,args:['--no-utf8-convert','--export-tags-to=-',destination],timeoutMs:30000,
        stdoutFile:path.join(job,`read-${i+1}.stdout.log`),stderrFile:path.join(job,`read-${i+1}.stderr.log`)});
      if(read.code!==0||read.termination!=='none'||read.error||!read.safeToReleaseLock||read.processState!=='exited'||read.stderr.trim())throw Error('Tag readback failed');
      const readLog=await plain(path.join(job,`read-${i+1}.stdout.log`));
      if((await lstat(readLog)).size>128*1024)throw Error('Tag readback exceeds limit');
      const readText=new TextDecoder('utf-8',{fatal:true}).decode(await readFile(readLog,{signal}));
      if(readText!==read.stdout)throw Error('Tag readback/log disagree');checkReadback(readText,p.tags);
      const logs=path.join(job,`after-${i+1}`);await mkdir(logs);await privacy(logs);
      const a=await verifyFlac(r.tools,destination,p.track,logs,signal,run);healthy(a,p.track,p.expectedSamples);
      if(a.pcmMD5!==checks[i]!.pcmMD5||!same(tagged,await snapshot(destination,signal))||!same(before[i],await snapshot(source.file,signal)))throw Error('Tagged copy PCM/source changed');
      outputs.push(tagged);
      await save(`track-${i+1}.json`,{outputName:p.outputName,audio:a,readbackMatched:true,sourceUnchanged:true});
    }
    for(const [i,s] of r.sources.entries())if(!same(before[i],await snapshot(s.file,signal)))throw Error('Source changed at final gate');
    for(const output of outputs)if(!same(output,await snapshot(output.file,signal)))throw Error('Tagged copy changed at final gate');
    if(!same((await readdir(audio)).sort(),plan.map(p=>p.outputName).sort()))throw Error('Unexpected/partial tagged output');
    await guardRecord();await save('result.json',{status:'review-required',tracks:plan.length,sourceUnchanged:true,metadata,external:'not-run',ctdb:'not-run',publicationImplemented:false});
    await guardRecord();return report('review-required',plan.length);
  }catch{
    if(job&&ownedJob){try{await plain(job);await writeNew(path.join(job,uncertain?'recovery-required.json':'failure.json'),{status:'failed',processUncertain:uncertain,publicationImplemented:false});}catch{/* Preserve occupied/partial files. */}}
    return report(signal.aborted&&signal.reason==='cancel'&&!uncertain?'stopped':'failed');
  }finally{clearTimeout(timer);ports.signal?.removeEventListener('abort',abort);}
}

