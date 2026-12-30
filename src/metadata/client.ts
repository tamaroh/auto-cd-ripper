import type { Toc } from '../model.js';
import { discIdentity } from './discid.js';
import { exactRequest,releaseRequest,MbHttp,MetadataIoError,MB_HTTP_TIMEOUT_MS, type MbTransport, type MbEvidence, type RateGate,type EvidenceSink,type HttpLocalHooks } from './http.js';
import { inspectDiscLookup,resolveRelease,outcome,type Resolution } from './resolve.js';

export interface MetadataResult {resolution:Resolution;evidence:readonly MbEvidence[];ioUncertain:boolean}
/** Fake-port orchestration only; no HTTP implementation, CLI, filesystem, tags or cover art. */
export class MusicBrainzCandidates {
  constructor(private readonly transport:MbTransport,private readonly gate?:RateGate,private readonly evidenceSink?:EvidenceSink,private readonly hooks:HttpLocalHooks={}){}
  async lookup(toc:Toc,signal?:AbortSignal,timeoutMs=MB_HTTP_TIMEOUT_MS):Promise<MetadataResult>{
    const identity=discIdentity(toc), http=new MbHttp(this.transport,this.gate,this.evidenceSink,this.hooks);
    let resolution=outcome('unavailable'),ioUncertain=false;
    try{
      const lookup=await http.get(exactRequest(identity.id),signal,timeoutMs);
      if(lookup.status===404)resolution=outcome('not-found',['Exact Disc ID not found; no fuzzy fallback']);
      else if(lookup.status!==200)resolution=outcome('unavailable',[`MusicBrainz HTTP ${lookup.status}; no automatic retry`]);
      else {
        resolution=inspectDiscLookup(identity,lookup.value);
        if(resolution.detailRequired){
          const id=resolution.releaseCandidates[0]!, detail=await http.get(releaseRequest(id),signal,timeoutMs);
          resolution=detail.status===200?resolveRelease(identity,id,detail.value):outcome(detail.status===404?'review-required':'unavailable',[`Release detail HTTP ${detail.status}`]);
        }
      }
      if(signal?.aborted)resolution=outcome('unavailable',['Metadata lookup cancelled; candidate not accepted']);
    }catch(e){resolution=outcome('unavailable',[String(e)]);ioUncertain=e instanceof MetadataIoError&&e.uncertain;}
    return {resolution,evidence:http.evidence,ioUncertain};
  }
}
