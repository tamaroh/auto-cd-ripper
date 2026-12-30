import {readFile} from 'node:fs/promises';
import {snapshot} from '../metadata/input.js';
import {strictJson} from '../metadata/http.js';
import {digest} from '../metadata/private-store.js';
import {tagCopies,type CopyTagStorage,type CopyTagPorts} from './copy.js';
import {validateManualRecord,manualContentPin,type ManualRecord} from './manual-record.js';

/** One explicitly confirmed local JSON record. Fixture injection only; normal CLI cannot read or execute it. */
export async function tagManualRecord(file:string,confirmation:{recordSHA256:string;userConfirmed:true},storage:Omit<CopyTagStorage,'sources'>,ports?:CopyTagPorts){
  const result=(status:string)=>({status,tracks:0,publicationImplemented:false as const,metadataProvenance:'manual-review' as const});
  if(!ports)return result('disabled-pending-review');
  const signal=AbortSignal.any([ports.signal??new AbortController().signal,AbortSignal.timeout(120000)]);
  try{
    if(confirmation.userConfirmed!==true||!/^[a-f0-9]{64}$/.test(confirmation.recordSHA256))throw Error('Explicit confirmed record pin required');
    const before=await snapshot(file,signal);if(before.bytes>262144||before.sha256!==confirmation.recordSHA256)throw Error('Manual file pin/limit mismatch');
    const bytes=await readFile(file,{signal}),record=strictJson(bytes) as ManualRecord;
    if(digest(bytes)!==before.sha256||JSON.stringify(before)!==JSON.stringify(await snapshot(file,signal)))throw Error('Manual record changed');
    validateManualRecord(record);
    // Recheck the confirmed input at every native boundary and the final result boundary.
    const check=async()=>{signal.throwIfAborted();if(JSON.stringify(before)!==JSON.stringify(await snapshot(file,signal)))throw Error('Confirmed manual record changed');await ports.manualRecordGuard?.(signal);signal.throwIfAborted();};
    const tagged=await tagCopies({...storage,toc:record.toc,outputNames:record.tracks.map(t=>t.outputName),
      sources:record.tracks.map(t=>({track:t.number,file:t.sourceFile,sha256:t.sourceSHA256})),
      manual:{record,recordSHA256:before.sha256,contentPin:manualContentPin(record),userConfirmed:true}}, {...ports,manualRecordGuard:check,signal});
    return {...tagged,metadataProvenance:'manual-review' as const};
  }catch{return result('failed');}
}
