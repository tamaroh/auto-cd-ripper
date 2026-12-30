import {readFile,readdir,lstat} from 'node:fs/promises';
import path from 'node:path';
import {canonical,strictJson,MB_MAX_BYTES,type MbRequest} from './http.js';
import {discIdentity} from './discid.js';
import type {Toc} from '../model.js';
import {inspectDiscLookup,resolveRelease,outcome,type Resolution} from './resolve.js';
import {rootEvidence} from './root-policy.js';
import {digest,plain} from './private-store.js';
import {object,isHash} from './input.js';

interface EvidenceFile {name:string;sha256:string;bytes:number}
const required=['request.json','root-policy.json','before.json','after.json','candidate.json','result.json'];
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
async function json(file:string):Promise<{value:unknown;bytes:Buffer}>{
  await plain(file);const size=(await lstat(file)).size;
  if(size<=0||size>3*1024*1024)throw new Error('Incomplete/oversized evidence');
  const bytes=await readFile(file);if(bytes.length!==size)throw new Error('Evidence changed');
  return {value:strictJson(bytes),bytes};
}
async function evidence(directory:string):Promise<{files:EvidenceFile[];resolution:Resolution}>{
  await plain(directory);
  const names=(await readdir(directory)).filter(n=>n!=='completed.json').sort();
  if(required.some(n=>!names.includes(n))||names.some(n=>!required.includes(n)&&!/^(intent|response|observation)-[12]\.json$/.test(n)))
    throw new Error('Required evidence missing or recovery/failure/unknown file present');
  const values=new Map<string,unknown>(),files:EvidenceFile[]=[];
  for(const name of names){const r=await json(path.join(directory,name));values.set(name,r.value);files.push({name,sha256:digest(r.bytes),bytes:r.bytes.length});}
  const request=object(values.get('request.json')),identity=discIdentity(request.toc as Toc);
  rootEvidence(values.get('root-policy.json'));
  const before=values.get('before.json'),after=values.get('after.json');
  if(!Array.isArray(before)||before.length!==9+identity.toc.tracks.length||!same(before,after))throw new Error('Incomplete source snapshots');
  if(before.some(v=>{const s=object(v);return typeof s.file!=='string'||!isHash(s.sha256)||!Number.isSafeInteger(s.bytes)||Number(s.bytes)<=0;}))
    throw new Error('Invalid source snapshots');
  const first=object(before[0]);
  if(first.file!==request.requestFile||first.sha256!==request.requestSHA256)throw new Error('Request pin missing');
  const responses=[];
  for(let index=1;index<=2;index++){
    const r=values.get(`response-${index}.json`),intent=values.get(`intent-${index}.json`);
    if(r===undefined&&intent===undefined)continue;
    const response=object(r),i=object(intent),fixed=canonical(response.request as MbRequest);
    if(response.formatVersion===2){
      const observation=object(values.get(`observation-${index}.json`));
      if(observation.transportStarted!==true||observation.responseObserved!==true||observation.closure!=='confirmed'||
        observation.preflight!=='complete'||observation.postflight!=='complete'||observation.persistence!=='complete'||observation.wireState!=='unknown')
        throw new Error('Request stages incomplete or unknown');
    }else throw new Error('Unsupported response evidence version');
    if(!same(i.request,fixed)||response.sent!==true||![200,404].includes(Number(response.status))||typeof response.bodyBase64!=='string')
      throw new Error('Response/intent not proven');
    const raw=Buffer.from(response.bodyBase64,'base64');
    if(raw.length>MB_MAX_BYTES||raw.toString('base64')!==response.bodyBase64||response.bytes!==raw.length||response.sha256!==digest(raw))
      throw new Error('Invalid raw response evidence');
    responses.push({request:fixed,status:response.status,value:response.status===200?strictJson(raw):null});
  }
  const firstResponse=responses[0];
  if(!firstResponse||firstResponse.request.kind!=='exact-discid'||!firstResponse.request.url.includes('/'+identity.id+'?'))throw new Error('Exact response missing');
  let resolution=firstResponse.status===404?outcome('not-found',['Exact Disc ID not found; no fuzzy fallback']):inspectDiscLookup(identity,firstResponse.value);
  if(resolution.detailRequired){
    const second=responses[1],id=resolution.releaseCandidates[0]!;
    if(!second||second.request.kind!=='release-detail'||!second.request.url.includes('/'+id+'?'))throw new Error('Release evidence missing');
    resolution=second.status===200?resolveRelease(identity,id,second.value):outcome('review-required',['Release detail HTTP 404']);
  }else if(responses.length!==1)throw new Error('Unexpected additional response');
  const candidate=object(values.get('candidate.json')),result=object(values.get('result.json'));
  if(candidate.provisional!==true||candidate.ioUncertain!==false||!same(candidate.resolution,resolution)||result.kind!=='metadata'||
    result.status!=='review-required'||result.candidateStatus!==resolution.status||result.sourceUnchanged!==true||result.external!=='not-run'||
    result.ctdb!=='not-run'||result.publicationImplemented!==false)throw new Error('Candidate/result inconsistent with evidence');
  return {files,resolution};
}
export async function sealMetadataReceipt(directory:string):Promise<unknown>{
  const result=await evidence(directory);
  return {version:2,kind:'metadata-receipt',status:'review-required',files:result.files};
}
/** Reparse all finite evidence, verify hashes, and replay candidate resolution. Never trust mere file existence. */
export async function readMetadataReceipt(directory:string):Promise<Resolution>{
  const receipt=object((await json(path.join(directory,'completed.json'))).value),current=await evidence(directory);
  if(receipt.version!==2||receipt.kind!=='metadata-receipt'||receipt.status!=='review-required'||!same(receipt.files,current.files))
    throw new Error('Receipt incomplete or evidence changed');
  return current.resolution;
}
