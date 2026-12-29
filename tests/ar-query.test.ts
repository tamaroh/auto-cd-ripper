import { expect, test, vi } from 'vitest';
import { describeArRequest, AR_MAX_BYTES } from '../src/ar-plan.js';
import { queryArV2, type ArResponse, type ArTransport } from '../src/ar-query.js';
import { syntheticCalculation, packedRecord } from './ar-helpers.js';
const {calculation:c}=syntheticCalculation(), record=packedRecord(c), request=describeArRequest(c.plan);
const body=async function* (b:Uint8Array) {if(b.length)yield b;};
const response=(overrides:Partial<ArResponse>={}):ArResponse=>({status:200,url:request.url,headers:{'Content-Length':String(record.length)},body:body(record),...overrides});
test('one GET specification carries only public IDs; bounded bytes preserved and inputs unchanged',async()=>{
  const snapshot=structuredClone(c), calls:unknown[]=[];
  const port:ArTransport=async(r)=>{calls.push(r);return response();};
  const r=await queryArV2(c,port,{timeoutMs:1000});
  expect(c).toEqual(snapshot);expect(calls).toEqual([request]);
  expect(r.report.status).toBe('all-tracks-matched');expect(r.safeToReleaseLock).toBe(true);
  expect(r.responseBody).toEqual(record);
  expect(r.request.url).not.toMatch(/toc=|offset=|pcm|file|hash|submit|parity|metadata/i);
});
test.each(['redirect','different-origin','http','query','500','gzip','location','duplicate-header','long-header','negative-length','header-injection','invalid-name','non-string-value'])('reject %s with no fallback/second request',async kind=>{
  const overrides:Partial<ArResponse>={};
  if(kind==='redirect') overrides.status=302;
  if(kind==='different-origin') overrides.url='https://example.invalid/parity';
  if(kind==='http') overrides.url=request.url.replace('https:','http:');
  if(kind==='query') overrides.url=request.url+'?x=1';
  if(kind==='500') overrides.status=500;
  if(kind==='gzip') overrides.headers={'content-encoding':'gzip'};
  if(kind==='location') overrides.headers={location:'https://example.invalid/repair'};
  if(kind==='duplicate-header') overrides.headers={'content-length':'1','Content-Length':'2'};
  if(kind==='long-header') overrides.headers={'content-length':String(AR_MAX_BYTES+1)};
  if(kind==='negative-length') overrides.headers={'content-length':'-1'};
  if(kind==='header-injection') overrides.headers={'x-header':'a\r\nb'};
  if(kind==='invalid-name') overrides.headers={'bad name':'value'};
  if(kind==='non-string-value') overrides.headers={'content-length':1 as unknown as string};
  let calls=0,reads=0;
  overrides.body={async *[Symbol.asyncIterator](){reads++;yield record;}};
  const r=await queryArV2(c,async()=>{calls++;return response(overrides);},{timeoutMs:1000});
  expect(calls).toBe(1);expect(reads).toBe(0);expect(r.report.status).toBe('unavailable');expect(r.safeToReleaseLock).toBe(false);
});
test('404 is not-found and does not retry',async()=>{
  let calls=0;const r=await queryArV2(c,async()=>{calls++;return response({status:404,headers:{},body:body(Buffer.alloc(0))});},{timeoutMs:1000});
  expect(calls).toBe(1);expect(r.report.status).toBe('not-found');expect(r.safeToReleaseLock).toBe(true);
});
test.each(['length','html','oversize','empty-chunk'])('bad %s body cannot match',async kind=>{
  const overrides:Partial<ArResponse>={headers:{}};
  if(kind==='length') overrides.headers={'content-length':'1'};
  if(kind==='html') overrides.body=body(Buffer.from('<html>not a record</html>'));
  if(kind==='oversize') overrides.body=body(Buffer.alloc(AR_MAX_BYTES+1));
  if(kind==='empty-chunk') overrides.body={async *[Symbol.asyncIterator](){yield Buffer.alloc(0);}};
  const r=await queryArV2(c,async()=>response(overrides),{timeoutMs:1000});
  expect(r.report.status).toBe('unavailable');expect(r.responseBody.length).toBeLessThanOrEqual(AR_MAX_BYTES);
});
test('incomplete local PCM never invokes transport',async()=>{
  let calls=0;
  await expect(queryArV2({...c,totalFrames:c.totalFrames-6},async()=>{calls++;return response();},{timeoutMs:1000})).rejects.toThrow('local');
  expect(calls).toBe(0);
});
test('already aborted query never invokes transport',async()=>{
  const a=new AbortController();a.abort();let calls=0;
  const r=await queryArV2(c,async()=>{calls++;return response();},{timeoutMs:1000,signal:a.signal});
  expect(calls).toBe(0);expect(r.report.status).toBe('unavailable');expect(r.safeToReleaseLock).toBe(false);
});
test.each(['transport','body'])('noncooperative %s is deadline bounded and closure remains unknown',async kind=>{
  vi.useFakeTimers();
  try {
    let signal:AbortSignal|undefined,returned=false;
    const port:ArTransport=async(_r,s)=>{
      signal=s;
      if(kind==='transport')return await new Promise<ArResponse>(()=>{});
      return response({headers:{},body:{[Symbol.asyncIterator](){let n=0;return {
        next:async()=>{if(n++===0)return {done:false,value:record};return await new Promise<IteratorResult<Uint8Array>>(()=>{});},
        return:async()=>{returned=true;return await new Promise<IteratorResult<Uint8Array>>(()=>{});},
      };}}});
    };
    const pending=queryArV2(c,port,{timeoutMs:50});
    await vi.advanceTimersByTimeAsync(51);
    const r=await pending;
    expect(r.report.status).toBe('unavailable');expect(r.safeToReleaseLock).toBe(false);expect(signal?.aborted).toBe(true);
    if(kind==='body'){expect(returned).toBe(true);expect(r.responseBody).toEqual(record);}
  }finally{vi.useRealTimers();}
});
test('caller mutation after transport starts cannot alter the result',async()=>{
  const local=structuredClone(c);
  const r=await queryArV2(local,async()=>{local.checksums=[];return response();},{timeoutMs:1000});
  expect(r.report.status).toBe('all-tracks-matched');
});
test('parent cancellation during an outstanding response is bounded and never marks match',async()=>{
  const a=new AbortController();let called=false;
  const pending=queryArV2(c,async()=>{called=true;return await new Promise<ArResponse>(()=>{});},{timeoutMs:1000,signal:a.signal});
  expect(called).toBe(true);a.abort('cancel');
  const r=await pending;expect(r.report.status).toBe('unavailable');expect(r.safeToReleaseLock).toBe(false);
});
test('cancellation at EOF cannot accept a matching result delivered in the same turn',async()=>{
  const a=new AbortController();let n=0;
  const stream:AsyncIterable<Uint8Array>={[Symbol.asyncIterator](){return {next:async()=>{
    if(n++===0)return {done:false,value:record};
    return {get done(){queueMicrotask(()=>a.abort('cancel'));return true as const;},value:undefined};
  }};}};
  const r=await queryArV2(c,async()=>response({body:stream}),{timeoutMs:1000,signal:a.signal});
  expect(r.report.status).toBe('unavailable');expect(r.safeToReleaseLock).toBe(false);
});
