import { discIdentity } from './discid.js';
import type { Toc } from '../model.js';

export const MB_MAX_BYTES=1024*1024;
const headers=Object.freeze({'User-Agent':'auto-cd-ripper/0.1 ( https://github.com/tamaroh/auto-cd-ripper/issues )',
  Accept:'application/json','Accept-Encoding':'identity'});
export interface MbRequest {kind:'exact-discid'|'release-detail';method:'GET';url:string;redirect:'error';credentials:'omit';headers:Readonly<Record<string,string>>}
export interface MbResponse {status:number;url:string;headers:Record<string,string>;body:AsyncIterable<Uint8Array>}
/** Transport must honor redirect/credentials and close on abort. No CLI connects it yet. */
export type MbTransport=(request:MbRequest,signal:AbortSignal)=>Promise<MbResponse>;
export function exactRequest(id:string):MbRequest {
  if(!/^[A-Za-z0-9._]{27}-$/.test(id))throw new Error('Invalid Disc ID');
  return Object.freeze({kind:'exact-discid',method:'GET',url:`https://musicbrainz.org/ws/2/discid/${id}?cdstubs=no&fmt=json`,redirect:'error',credentials:'omit',headers});
}
export function releaseRequest(id:string):MbRequest {
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))throw new Error('Invalid release MBID');
  return Object.freeze({kind:'release-detail',method:'GET',url:`https://musicbrainz.org/ws/2/release/${id}?inc=recordings+artist-credits+discids&fmt=json`,redirect:'error',credentials:'omit',headers});
}
/** Planning only, deliberately a different type with no executor or automatic selection. */
export function approximatePlan(input: Toc) {
  const {toc}=discIdentity(input);
  const encoded=[toc.firstTrack,toc.lastTrack,toc.leadout,...toc.tracks.map(t=>t.offsetSectors)].join('+');
  return Object.freeze({kind:'approximate-toc' as const,automaticSelection:false,
    url:`https://musicbrainz.org/ws/2/discid/-?cdstubs=no&toc=${encoded}&fmt=json`});
}
export function canonical(request:MbRequest):MbRequest {
  const id=new URL(request.url).pathname.split('/').at(-1)!;
  const expected=request.kind==='exact-discid'?exactRequest(id):request.kind==='release-detail'?releaseRequest(id):null;
  if(!expected||request.url!==expected.url||request.method!=='GET'||request.redirect!=='error'||request.credentials!=='omit'||
      JSON.stringify(request.headers)!==JSON.stringify(headers)||Object.keys(request).sort().join(',')!=='credentials,headers,kind,method,redirect,url')
    throw new Error('Only fixed MusicBrainz GET plans are supported');
  return expected;
}
export class MetadataIoError extends Error {constructor(message:string,readonly uncertain:boolean){super(message);}}
export function strictJson(bytes:Buffer):unknown {
  const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes),value:unknown=JSON.parse(source);
  // JSON.parse validates grammar; this nonrecursive scan rejects hidden duplicate keys.
  const stack:({keys:Set<string>;keyExpected:boolean}|null)[]=[];
  for(let i=0;i<source.length;i++) {
    const c=source[i];
    if(c==='"') {
      let end=i+1;for(;end<source.length;end++){if(source[end]==='\\')end++;else if(source[end]==='"')break;}
      const top=stack.at(-1);
      if(top?.keyExpected){const key=JSON.parse(source.slice(i,end+1)) as string;
        if(top.keys.has(key))throw new Error('Duplicate JSON key');top.keys.add(key);top.keyExpected=false;}
      i=end;
    }else if(c==='{'){stack.push({keys:new Set(),keyExpected:true});}
    else if(c==='[')stack.push(null);
    else if(c==='}'||c===']')stack.pop();
    else if(c===','&&stack.at(-1))stack.at(-1)!.keyExpected=true;
    if(stack.length>64)throw new Error('JSON nesting limit exceeded');
  }
  return value;
}
export class RateGate {
  private tail:Promise<unknown>=Promise.resolve();
  private next=0;
  private blocked=false;
  block():void {this.blocked=true;}
  coolDown(ms:number):void {this.next=Math.max(this.next,performance.now()+ms);}
  run<T>(operation:()=>Promise<T>,signal:AbortSignal):Promise<T> {
    if(this.blocked)return Promise.reject(new MetadataIoError('Previous I/O closure unknown; no new request',true));
    const result=this.tail.then(async()=>{
      if(this.blocked)throw new MetadataIoError('Previous I/O closure unknown; no new request',true);
      signal.throwIfAborted();
      while(this.next>performance.now())await new Promise<void>((resolve,reject)=>{
        const wait=Math.min(1000,this.next-performance.now()); // Never overflow Node's timer range.
        const cancel=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);reject(new Error('Rate wait cancelled'));};
        const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},wait);
        signal.addEventListener('abort',cancel,{once:true});
      });
      signal.throwIfAborted();
      if(this.blocked)throw new MetadataIoError('Previous I/O closure unknown; no new request',true);
      this.next=performance.now()+1100; // Monotonic, serial + margin above one call per second.
      return operation();
    });
    this.tail=result.catch(()=>{});return result;
  }
}
const sharedGate=new RateGate();
export interface MbEvidence {request:MbRequest;sent:boolean;status:number|null;rawBody:Uint8Array}
export type EvidenceSink=(evidence:MbEvidence)=>Promise<void>;
export class MbHttp {
  readonly evidence:MbEvidence[]=[];
  constructor(private readonly transport:MbTransport,private readonly gate=sharedGate,private readonly evidenceSink?:EvidenceSink){}
  async get(plan:MbRequest,parent?:AbortSignal,timeoutMs=5000):Promise<{status:number;value:unknown}> {
    const request=canonical(plan);
    if(!Number.isInteger(timeoutMs)||timeoutMs<10||timeoutMs>30000)throw new Error('Invalid metadata deadline');
    const controller=new AbortController(), pieces:Buffer[]=[];
    const evidence:MbEvidence={request,sent:false,status:null,rawBody:Buffer.alloc(0)};this.evidence.push(evidence);
    let started=false,complete=false,iterator:AsyncIterator<Uint8Array>|undefined;
    const abort=()=>controller.abort(parent?.reason??'cancel');
    parent?.addEventListener('abort',abort,{once:true});if(parent?.aborted)abort();
    const timer=setTimeout(()=>controller.abort('deadline'),timeoutMs);
    const guard=()=>controller.signal.throwIfAborted();
    let stopListener=()=>{};
    const stopped=new Promise<never>((_,reject)=>{
      stopListener=()=>reject(new MetadataIoError('Metadata request aborted/deadline',started&&!complete));
      controller.signal.addEventListener('abort',stopListener,{once:true});if(controller.signal.aborted)stopListener();
    });
    const operation=this.gate.run(async()=>{
      guard();started=true;evidence.sent=true;
      const response=await this.transport(request,controller.signal);guard();evidence.status=response.status;
      if(response.url!==request.url||![200,404,429,503].includes(response.status))throw new Error('Unexpected status/URL; no follow or retry');
      const normalized=new Map<string,string>();
      if(Object.keys(response.headers).length>32)throw new Error('Too many response headers');
      for(const [key,value] of Object.entries(response.headers)){
        const name=key.toLowerCase();
        if(!/^[a-z0-9-]{1,64}$/i.test(key)||typeof value!=='string'||value.length>512||/[\r\n\0]/.test(value)||normalized.has(name))throw new Error('Invalid/duplicate response header');
        normalized.set(name,value);
      }
      if(normalized.has('location')||(normalized.has('content-encoding')&&normalized.get('content-encoding')!=='identity'))throw new Error('Redirect/compression rejected');
      const length=normalized.get('content-length');
      if(length!==undefined&&(!/^(0|[1-9]\d*)$/.test(length)||Number(length)>MB_MAX_BYTES))throw new Error('Invalid response size');
      if(response.status===200&&!/^application\/json(?:;\s*charset=utf-8)?$/i.test(normalized.get('content-type')??''))throw new Error('JSON content type required');
      let size=0;iterator=response.body[Symbol.asyncIterator]();
      for(;;){guard();const item=await iterator.next();guard();if(item.done){complete=true;break;}
        if(!(item.value instanceof Uint8Array)||!item.value.length||size+item.value.length>MB_MAX_BYTES)throw new Error('Invalid/oversized response body');
        size+=item.value.length;pieces.push(Buffer.from(item.value));
      }
      if(length!==undefined&&Number(length)!==size)throw new Error('Response length mismatch');
      if(response.status===429||response.status===503){
        const retry=normalized.get('retry-after');
        let cooldown=60000;
        if(retry&&/^\d+$/.test(retry)){
          const seconds=Number(retry);
          cooldown=Number.isSafeInteger(seconds)&&seconds<=Number.MAX_SAFE_INTEGER/1000?seconds*1000:Number.MAX_SAFE_INTEGER/4;
        }else if(retry&&/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(retry)){
          const when=Date.parse(retry);if(Number.isFinite(when))cooldown=Math.max(0,when-Date.now());
        }
        this.gate.coolDown(cooldown);
      }
      const value=response.status===200?strictJson(Buffer.concat(pieces)):null;
      evidence.rawBody=Buffer.concat(pieces);
      await this.evidenceSink?.(evidence);guard();
      return {status:response.status,value};
    },controller.signal);
    try {
      const result=await Promise.race([operation,stopped]);guard();return result;
    }catch(e){
      const uncertain=started&&!complete || e instanceof MetadataIoError&&e.uncertain;
      if(uncertain)this.gate.block();
      throw new MetadataIoError(String(e),uncertain);
    }finally{
      clearTimeout(timer);parent?.removeEventListener('abort',abort);controller.signal.removeEventListener('abort',stopListener);
      evidence.rawBody=Buffer.concat(pieces);
      if(!complete){controller.abort('stop');try{void iterator?.return?.().catch(()=>{});}catch{/* No closure claim. */}}
    }
  }
}
