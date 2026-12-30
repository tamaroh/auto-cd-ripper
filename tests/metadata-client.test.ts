import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {MusicBrainzCandidates} from '../src/metadata/client.js';
import {MbHttp,RateGate,MetadataIoError,MB_MAX_BYTES,exactRequest,releaseRequest,approximatePlan,type MbRequest,type MbResponse,type MbTransport} from '../src/metadata/http.js';
import {metadataFixture,fakeId} from './metadata-helpers.js';
beforeEach(()=>vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date','performance']}));
afterEach(()=>vi.useRealTimers());
const stream=async function* (bytes:Uint8Array){if(bytes.length)yield bytes;};
function response(request:MbRequest,value:unknown,overrides:Partial<MbResponse>={}):MbResponse {
  const b=Buffer.from(JSON.stringify(value));
  return {status:200,url:request.url,headers:{'content-type':'application/json; charset=utf-8','content-length':String(b.length)},body:stream(b),...overrides};
}
test('exact two-step lookup uses fixed minimal GETs, contact UA and no TOC/secret/body',async()=>{
  const f=metadataFixture(),calls:{r:MbRequest;at:number}[]=[];
  const port:MbTransport=async r=>{calls.push({r,at:performance.now()});return response(r,r.kind==='exact-discid'?f.lookup:f.release);};
  const promise=new MusicBrainzCandidates(port,new RateGate()).lookup(f.toc);
  await vi.advanceTimersByTimeAsync(2200);const result=await promise;
  expect(result.resolution.status).toBe('resolved');expect(calls).toHaveLength(2);expect(calls[1]!.at-calls[0]!.at).toBeGreaterThanOrEqual(1100);
  expect(calls[0]!.r.url).toBe(`https://musicbrainz.org/ws/2/discid/${f.identity.id}?cdstubs=no&fmt=json`);
  expect(calls[1]!.r).toEqual(releaseRequest(fakeId(1)));
  for(const {r}of calls){expect(r).toMatchObject({method:'GET',redirect:'error',credentials:'omit'});expect(r.headers['User-Agent']).toContain('https://github.com/tamaroh/auto-cd-ripper/issues');expect(r.url).not.toMatch(/toc=|hash|file|token|submit|artwork/);expect(r).not.toHaveProperty('body');}
  expect(result.evidence.every(e=>e.sent)).toBe(true);expect(result.ioUncertain).toBe(false);
  expect(result.resolution).toMatchObject({ripVerification:'review-required',tagWritingImplemented:false,publicationImplemented:false});
});
test('404 and multiple releases never trigger approximate search or detail selection',async()=>{
  const f=metadataFixture();let calls=0;
  const c=new MusicBrainzCandidates(async r=>{calls++;return response(r,{}, {status:404});},new RateGate());
  const p=c.lookup(f.toc);await vi.advanceTimersByTimeAsync(0);expect((await p).resolution.status).toBe('not-found');expect(calls).toBe(1);
  f.lookup.releases.push({id:fakeId(2)});calls=0;
  const p2=new MusicBrainzCandidates(async r=>{calls++;return response(r,f.lookup);},new RateGate()).lookup(f.toc);
  await vi.advanceTimersByTimeAsync(0);expect((await p2).resolution.status).toBe('ambiguous');expect(calls).toBe(1);
});
test('approximation is a separate nonexecutable plan with manual review semantics',async()=>{
  const f=metadataFixture(),p=approximatePlan(f.toc);expect(p).toMatchObject({kind:'approximate-toc',automaticSelection:false});
  expect(p.url).toContain('/discid/-?cdstubs=no&toc=');let calls=0;
  const http=new MbHttp(async r=>{calls++;return response(r,f.lookup);},new RateGate());
  await expect(http.get(p as unknown as MbRequest)).rejects.toThrow();expect(calls).toBe(0);
});
test.each(['host','credentials','http','query','extra-body'])('forged request %s rejected before port',async kind=>{
  const f=metadataFixture(),r={...exactRequest(f.identity.id)};let calls=0;
  if(kind==='host')r.url=r.url.replace('musicbrainz.org','example.invalid');
  if(kind==='credentials')r.url=r.url.replace('https://','https://user:secret@');
  if(kind==='http')r.url=r.url.replace('https:','http:');if(kind==='query')r.url+='&toc=1';
  if(kind==='extra-body')Object.assign(r,{body:'SECRET'});
  const http=new MbHttp(async req=>{calls++;return response(req,{});},new RateGate());
  await expect(http.get(r)).rejects.toThrow();expect(calls).toBe(0);
});
test.each(['redirect','different-url','500','gzip','location','length','header','html','utf8','oversize','json'])('bad response %s cannot resolve or retry',async kind=>{
  const f=metadataFixture();let calls=0;
  const port:MbTransport=async r=>{
    calls++;const o:Partial<MbResponse>={};
    if(kind==='redirect')o.status=302;if(kind==='different-url')o.url='https://example.invalid/metadata';if(kind==='500')o.status=500;
    if(kind==='gzip')o.headers={'content-encoding':'gzip'};if(kind==='location')o.headers={location:'https://example.invalid/a'};
    if(kind==='length')o.headers={'content-length':String(MB_MAX_BYTES+1)};if(kind==='header')o.headers={'bad header':'x'};
    if(kind==='html')o.headers={'content-type':'text/html'};
    if(kind==='utf8'){o.headers={'content-type':'application/json'};o.body=stream(Buffer.from([0xc3,0x28]));}
    if(kind==='oversize'){o.headers={'content-type':'application/json'};o.body=stream(Buffer.alloc(MB_MAX_BYTES+1));}
    if(kind==='json'){o.headers={'content-type':'application/json'};o.body=stream(Buffer.from('{broken'));}
    return response(r,f.lookup,o);
  };
  const p=new MusicBrainzCandidates(port,new RateGate()).lookup(f.toc);await vi.advanceTimersByTimeAsync(300);const result=await p;
  expect(result.resolution).toMatchObject({status:'unavailable',selected:null});expect(calls).toBe(1);
  expect(result.evidence[0]!.rawBody.length).toBeLessThanOrEqual(MB_MAX_BYTES);
});
test.each(['duplicate','escaped-duplicate','deep'])('strict JSON rejects %s before metadata selection',async kind=>{
  const f=metadataFixture();
  const raw=kind==='deep'?'['.repeat(65)+'0'+']'.repeat(65):
    `{"id":"ignored","${kind==='duplicate'?'id':'\\u0069d'}":"${f.identity.id}"}`;
  const p=new MusicBrainzCandidates(async r=>response(r,{}, {headers:{'content-type':'application/json'},body:stream(Buffer.from(raw))}),new RateGate()).lookup(f.toc);
  await vi.advanceTimersByTimeAsync(0);const r=await p;
  expect(r.resolution.status).toBe('unavailable');expect(r.resolution.selected).toBeNull();expect(r.ioUncertain).toBe(false);
});
test('429/503 never auto-retry; shared gate honors Retry-After before a manual new request',async()=>{
  const f=metadataFixture(),times:number[]=[],http=new MbHttp(async r=>{
    times.push(performance.now());return response(r,{},times.length===1?{status:503,headers:{'retry-after':'5'}}:{});
  },new RateGate());
  const a=http.get(exactRequest(f.identity.id));await vi.advanceTimersByTimeAsync(0);expect((await a).status).toBe(503);expect(times).toHaveLength(1);
  const b=http.get(exactRequest(f.identity.id),undefined,5000);await vi.advanceTimersByTimeAsync(4999);expect(times).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(2);expect((await b).status).toBe(200);expect(times[1]!-times[0]!).toBeGreaterThanOrEqual(5000);
});
test('rate wait has a bounded deadline and a cancelled queued request is never sent later',async()=>{
  const f=metadataFixture();let calls=0;
  const http=new MbHttp(async r=>{calls++;return response(r,{},calls===1?{status:429,headers:{'retry-after':'unknown'}}:{});},new RateGate());
  const a=http.get(exactRequest(f.identity.id));await vi.advanceTimersByTimeAsync(0);await a;
  const overall=new AbortController();setTimeout(()=>overall.abort('deadline'),50);
  const p=http.get(exactRequest(f.identity.id),overall.signal,5000).catch(e=>e);await vi.advanceTimersByTimeAsync(51);
  expect(await p).toBeInstanceOf(MetadataIoError);await vi.advanceTimersByTimeAsync(60000);expect(calls).toBe(1);
});
test.each(['http-date','long-seconds'])('Retry-After %s never truncates the server cooldown or overflows timers',async kind=>{
  const f=metadataFixture();let calls=0;
  const retry=kind==='http-date'?new Date(Date.now()+7200000).toUTCString():'9999999999';
  const http=new MbHttp(async r=>{calls++;return response(r,{}, {status:503,headers:{'retry-after':retry}});},new RateGate());
  const a=http.get(exactRequest(f.identity.id));await vi.advanceTimersByTimeAsync(0);await a;
  const overall=new AbortController();setTimeout(()=>overall.abort('deadline'),50);
  const b=http.get(exactRequest(f.identity.id),overall.signal,5000).catch(e=>e);await vi.advanceTimersByTimeAsync(51);
  expect(await b).toBeInstanceOf(MetadataIoError);expect(calls).toBe(1);
});
test.each(['transport','body'])('noncooperative %s is bounded, blocks further I/O and preserves evidence',async kind=>{
  const f=metadataFixture(),gate=new RateGate();let calls=0;
  const client=new MusicBrainzCandidates(async r=>{
    calls++;if(kind==='transport')return await new Promise<MbResponse>(()=>{});
    return response(r,f.lookup,{headers:{'content-type':'application/json'},body:{[Symbol.asyncIterator](){let n=0;return {
      next:async()=>{if(n++===0)return {done:false,value:Buffer.from('prefix')};return await new Promise<IteratorResult<Uint8Array>>(()=>{});},
      return:async()=>await new Promise<IteratorResult<Uint8Array>>(()=>{}),
    };}}});
  },gate);
  const p=client.lookup(f.toc,undefined,50);await vi.advanceTimersByTimeAsync(301);const r=await p;
  expect(r.ioUncertain).toBe(true);expect(r.resolution.selected).toBeNull();
  const p2=client.lookup(f.toc);await vi.advanceTimersByTimeAsync(0);expect((await p2).ioUncertain).toBe(true);expect(calls).toBe(1);
  if(kind==='body')expect(r.evidence[0]!.rawBody).toEqual(Buffer.from('prefix'));
});
test('pre-cancelled lookup sends no request; cancellation at EOF cannot select metadata',async()=>{
  const f=metadataFixture(),a=new AbortController();a.abort();let calls=0;
  const p=new MusicBrainzCandidates(async r=>{calls++;return response(r,f.lookup);},new RateGate()).lookup(f.toc,a.signal);
  await vi.advanceTimersByTimeAsync(0);expect((await p).resolution.status).toBe('unavailable');expect(calls).toBe(0);
  const b=new AbortController();let next=0;
  const body:AsyncIterable<Uint8Array>={[Symbol.asyncIterator](){return {next:async()=>{
    if(next++===0)return {done:false,value:Buffer.from(JSON.stringify(f.lookup))};
    return {get done(){queueMicrotask(()=>b.abort());return true as const;},value:undefined};
  }};}};
  const p2=new MusicBrainzCandidates(async r=>response(r,f.lookup,{headers:{'content-type':'application/json'},body}),new RateGate()).lookup(f.toc,b.signal);
  await vi.advanceTimersByTimeAsync(0);expect((await p2).resolution.selected).toBeNull();
});
test('concurrent lookups are serialized at 1.1s spacing and keep separate evidence',async()=>{
  const f=metadataFixture(),g=metadataFixture(3,2),times:number[]=[],gate=new RateGate();
  const port:MbTransport=async r=>{
    times.push(performance.now());const selected=r.url.includes(f.identity.id)||r.url.includes(fakeId(1))?f:g;
    return response(r,r.kind==='exact-discid'?selected.lookup:selected.release);
  };
  const client=new MusicBrainzCandidates(port,gate),a=client.lookup(f.toc),b=client.lookup(g.toc);
  await vi.advanceTimersByTimeAsync(4400);const [ra,rb]=await Promise.all([a,b]);
  expect(ra.resolution.status).toBe('resolved');expect(rb.resolution.status).toBe('resolved');
  expect(ra.evidence).toHaveLength(2);expect(rb.evidence).toHaveLength(2);
  expect(ra.evidence[0]!.request.url).toContain(f.identity.id);expect(rb.evidence[0]!.request.url).toContain(g.identity.id);
  for(let i=1;i<times.length;i++)expect(times[i]!-times[i-1]!).toBeGreaterThanOrEqual(1100);
});
