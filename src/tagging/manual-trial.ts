import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {assertUnchanged,bindInput,snapshot,type MetadataInput} from '../metadata/input.js';
import {digest,writeNew} from '../metadata/private-store.js';
import {strictJson} from '../metadata/http.js';
import {rootEvidence,type RootProbe} from '../metadata/root-policy.js';
import {composeManualRecord,planManualTags,manualContentPin,type ManualRecord} from './manual-record.js';
import {tagManualRecord} from './manual.js';
import type {CopyTagPorts,CopyTagStorage} from './copy.js';

/** Reviewer-fixed local configuration, never CLI/environment supplied. No online/recovery capabilities. */
export interface ManualTrialPlan {
  version:1;operation:'copy-only-manual-tag';requestFile:string;requestSHA256:string;sourceClaim:string;
  recordFile:string;recordSHA256:string;storage:Omit<CopyTagStorage,'sources'>;
}
export interface ManualTrialPorts extends CopyTagPorts {fileProbe:RootProbe;directoryProbe:RootProbe}
export const manualTrialPin=(plan:ManualTrialPlan)=>digest(JSON.stringify(plan));
function sources(input:MetadataInput){
  return input.identity.toc.tracks.map(t=>{
    const n=String(t.number).padStart(2,'0'),file=path.join(input.source,`track-${n}`,`${n}.flac`);
    const f=input.files.find(s=>s.file===file);if(!f)throw Error('Bound source missing');
    return {track:t.number,file,sha256:f.sha256};
  });
}
/** Preparation only: caller supplies display fields; machine derives TOC/order/hash and numeric safe names. No writes. */
export async function composeBoundManualRecord(fields:Parameters<typeof composeManualRecord>[0],requestFile:string,requestSHA256:string,signal:AbortSignal){
  const input=await bindInput(requestFile,requestSHA256,signal),bound=sources(input);
  const record=composeManualRecord(fields,{toc:input.identity.toc,sources:bound,outputNames:bound.map(s=>`${String(s.track).padStart(2,'0')}.flac`)});
  await assertUnchanged(input,signal);return {record,sourceClaim:input.claim};
}
/** REVIEW-ONLY wrapper. No executable/normal CLI connection. Approval must be obtained separately for this exact plan. */
export async function runManualTrial(plan:ManualTrialPlan,approval:{planSHA256:string;operation:'copy-only-manual-tag';userConfirmed:true},ports?:ManualTrialPorts){
  const summary=(status:string)=>({status,tracks:0,metadataProvenance:'manual-review',musicBrainz:'not-run',external:'not-run',ctdb:'not-run',publicationImplemented:false});
  if(!ports)return summary('disabled-pending-review');
  const signal=AbortSignal.any([ports.signal??new AbortController().signal,AbortSignal.timeout(120000)]);
  try{
    const p=structuredClone(plan),a=structuredClone(approval);
    if(p.version!==1||p.operation!=='copy-only-manual-tag'||a.operation!==p.operation||a.userConfirmed!==true||a.planSHA256!==manualTrialPin(p)||
        !/^[a-f0-9]{64}$/.test(p.sourceClaim)||!/^tag-fixture-[a-f0-9]{32}$/.test(p.storage.jobName))throw Error('Scoped pinned approval required');
    if(p.storage.privateRoot!==ports.rootGate.root||path.dirname(p.recordFile)!==p.storage.privateRoot)throw Error('Fixed private record/root required');
    const input=await bindInput(p.requestFile,p.requestSHA256,signal);
    if(input.claim!==p.sourceClaim)throw Error('Different independently bound source');
    const before=await snapshot(p.recordFile,signal);
    if(before.bytes>262144||before.sha256!==p.recordSHA256)throw Error('Record pin mismatch');
    const bytes=await readFile(p.recordFile,{signal});if(digest(bytes)!==before.sha256)throw Error('Record changed');
    const record=strictJson(bytes) as ManualRecord,bound=sources(input);
    // Compare to the independent request, NOT a tuple reconstructed from the record itself.
    planManualTags({toc:input.identity.toc,outputNames:bound.map(s=>`${String(s.track).padStart(2,'0')}.flac`),
      manual:{record,recordSHA256:before.sha256,contentPin:manualContentPin(record),userConfirmed:true}},bound);
    const guard=async(s:AbortSignal)=>{
      await assertUnchanged(input,s);
      if(JSON.stringify(before)!==JSON.stringify(await snapshot(p.recordFile,s)))throw Error('Record changed');
      await ports.rootGate.verify(p.storage.privateRoot,s);rootEvidence(await ports.fileProbe(p.recordFile,s));
      await ports.manualRecordGuard?.(s);s.throwIfAborted();
    };
    await guard(signal);
    // Exclusive append, retained on failure/abort/unknown termination. No deletion/reset or alternative root.
    // A reviewer/user-approved new plan/job is required for any future attempt, never an implicit retry.
    await writeNew(path.join(p.storage.privateRoot,`${p.storage.jobName}.approval-once.json`),{version:1,operation:p.operation,planSHA256:a.planSHA256,sourceClaim:p.sourceClaim,recordSHA256:p.recordSHA256});
    signal.throwIfAborted();
    const privatePathGuard=async(file:string,isFile:boolean,s:AbortSignal)=>{rootEvidence(await (isFile?ports.fileProbe:ports.directoryProbe)(file,s));await ports.privatePathGuard?.(file,isFile,s);};
    const result=await tagManualRecord(p.recordFile,{recordSHA256:p.recordSHA256,userConfirmed:true},p.storage,{...ports,manualRecordGuard:guard,privatePathGuard,signal});
    return {...summary(result.status),tracks:result.tracks};
  }catch{return summary('failed');}
}
