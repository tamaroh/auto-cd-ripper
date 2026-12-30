import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {MbHttp,RateGate,MetadataIoError,exactRequest,type MbRequest,type MbResponse,type MbTransport} from '../src/metadata/http.js';
import {metadataFixture} from './metadata-helpers.js';
import {MusicBrainzCandidates} from '../src/metadata/client.js';
const delay=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
const request=()=>exactRequest(metadataFixture().identity.id);
const response=(r:MbRequest):MbResponse=>({status:200,url:r.url,headers:{'content-type':'application/json'},body:(async function*(){yield Buffer.from('{}');})()});
beforeEach(()=>vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date','performance']}));
afterEach(()=>vi.useRealTimers());

test('local preflight/postflight/persistence each exceed five seconds without spending the HTTP budget',async()=>{
  let calledAt=-1;
  const http=new MbHttp(async r=>{calledAt=performance.now();await delay(40);return response(r);},new RateGate(),async()=>delay(6001),{
    preflight:async()=>delay(6001),postflight:async()=>delay(6001),persistObservation:async()=>delay(6001),
  });
  const p=http.get(request(),undefined,50);await vi.advanceTimersByTimeAsync(25000);
  expect(await p).toEqual({status:200,value:{}});expect(calledAt).toBe(6001);
  const o=http.evidence[0]!.observation;
  expect(o).toMatchObject({preflight:'complete',postflight:'complete',persistence:'complete',transportStarted:true,closure:'confirmed',wireState:'unknown'});
  expect(o.events.find(e=>e.stage==='persistence-complete')!.elapsedMs).toBeGreaterThan(18000);
});
test('rate wait longer than five seconds does not start HTTP timer',async()=>{
  const gate=new RateGate();gate.coolDown(6001);let at=-1;
  const http=new MbHttp(async r=>{at=performance.now();await delay(40);return response(r);},gate);
  const p=http.get(request(),undefined,50);await vi.advanceTimersByTimeAsync(6100);expect((await p).status).toBe(200);expect(at).toBe(6001);
});
test('known unsent guard failure records not-started and does not claim unknown network',async()=>{
  let calls=0;
  const http=new MbHttp(async r=>{calls++;return response(r);},new RateGate(),undefined,{preflight:async()=>{await delay(6001);throw Error('fixture guard');}});
  const p=http.get(request(),undefined,50).catch(e=>e);await vi.advanceTimersByTimeAsync(6100);
  expect(await p).toMatchObject({uncertain:false});expect(calls).toBe(0);
  expect(http.evidence[0]).toMatchObject({sent:false,observation:{preflight:'failed',transportStarted:false,closure:'not-started',wireState:'not-started'}});
});
test('overall deadline cancels rate waiting with no later transport',async()=>{
  const gate=new RateGate();gate.coolDown(6001);let calls=0;const parent=new AbortController();setTimeout(()=>parent.abort('deadline'),100);
  const http=new MbHttp(async r=>{calls++;return response(r);},gate),p=http.get(request(),parent.signal,50).catch(e=>e);
  await vi.advanceTimersByTimeAsync(101);expect(await p).toMatchObject({uncertain:false});
  await vi.advanceTimersByTimeAsync(10000);expect(calls).toBe(0);expect(http.evidence[0]!.observation.transportStarted).toBe(false);
});
test('standalone overall fuse remains 120 seconds while a local worker is noncooperative',async()=>{
  let calls=0;const http=new MbHttp(async r=>{calls++;return response(r);},new RateGate(),undefined,{preflight:async()=>new Promise(()=>{})});
  const p=http.get(request(),undefined,50).catch(e=>e);await vi.advanceTimersByTimeAsync(120001);
  expect(await p).toMatchObject({uncertain:true});expect(calls).toBe(0);
  expect(http.evidence[0]!.observation).toMatchObject({preflight:'unknown',transportStarted:false,closure:'not-started'});
});
test('HTTP timeout starts at transport; unconfirmed close remains unknown and blocks gate',async()=>{
  const gate=new RateGate();let calls=0;
  const http=new MbHttp(async()=>{calls++;return new Promise(()=>{});},gate),p=http.get(request(),undefined,50).catch(e=>e);
  await vi.advanceTimersByTimeAsync(301);expect(await p).toMatchObject({uncertain:true});
  expect(http.evidence[0]!.observation).toMatchObject({transportStarted:true,closure:'unknown',wireState:'unknown'});
  const next=http.get(request()).catch(e=>e);await vi.advanceTimersByTimeAsync(0);expect(await next).toBeInstanceOf(MetadataIoError);expect(calls).toBe(1);
});
test('HTTP timeout with confirmed cooperative closure is distinct from unknown I/O',async()=>{
  const port:MbTransport=async(_r,signal,observe)=>new Promise((_resolve,reject)=>{
    signal.addEventListener('abort',()=>setTimeout(()=>{observe?.({stage:'closed'});reject(new MetadataIoError('fixture closed',false));},10),{once:true});
  });
  const http=new MbHttp(port,new RateGate()),p=http.get(request(),undefined,50).catch(e=>e);
  await vi.advanceTimersByTimeAsync(100);expect(await p).toMatchObject({uncertain:false});
  expect(http.evidence[0]!.observation).toMatchObject({transportStarted:true,closure:'confirmed',persistence:'not-started',postflight:'complete'});
});
test('overall cancel also waits briefly for explicit closure and never accepts a response',async()=>{
  const parent=new AbortController();setTimeout(()=>parent.abort('cancel'),20);
  const http=new MbHttp(async(_r,signal,observe)=>new Promise((_resolve,reject)=>{
    signal.addEventListener('abort',()=>setTimeout(()=>{observe?.({stage:'closed'});reject(new MetadataIoError('closed',false));},10),{once:true});
  }),new RateGate());
  const p=http.get(request(),parent.signal,5000).catch(e=>e);await vi.advanceTimersByTimeAsync(100);
  expect(await p).toMatchObject({uncertain:false});expect(http.evidence[0]!.observation.closure).toBe('confirmed');
});
test('response storage failure retains recovery despite confirmed network closure',async()=>{
  const http=new MbHttp(async r=>response(r),new RateGate(),async()=>{throw Error('fixture disk error');});
  const p=http.get(request()).catch(e=>e);await vi.advanceTimersByTimeAsync(0);expect(await p).toMatchObject({uncertain:true});
  expect(http.evidence[0]!.observation).toMatchObject({closure:'confirmed',persistence:'failed'});
});
test('late local save after overall deadline cannot change frozen observations or start another request',async()=>{
  const parent=new AbortController();setTimeout(()=>parent.abort('deadline'),100);let completeSave=()=>{},calls=0,audits=0;
  const http=new MbHttp(async r=>{calls++;return response(r);},new RateGate(),async()=>new Promise<void>(r=>completeSave=r),{persistObservation:async()=>{audits++;}});
  const p=http.get(request(),parent.signal).catch(e=>e);await vi.advanceTimersByTimeAsync(101);expect(await p).toMatchObject({uncertain:true});
  const before=JSON.stringify(http.evidence[0]!.observation);expect(http.evidence[0]!.observation.persistence).toBe('unknown');
  completeSave();await vi.advanceTimersByTimeAsync(0);expect(JSON.stringify(http.evidence[0]!.observation)).toBe(before);expect(calls).toBe(1);expect(audits).toBe(0);
});
test('postflight clock/rate failure cannot become a complete result',async()=>{
  const http=new MbHttp(async r=>response(r),new RateGate(),undefined,{postflight:async()=>{throw Error('fixture clock changed');}});
  const p=http.get(request()).catch(e=>e);await vi.advanceTimersByTimeAsync(0);expect(await p).toMatchObject({uncertain:true});
  expect(http.evidence[0]!.observation).toMatchObject({closure:'confirmed',postflight:'failed',persistence:'not-started'});
});
test('HTTP deadline cannot be expanded beyond thirty seconds',async()=>{
  let calls=0;const http=new MbHttp(async r=>{calls++;return response(r);});
  await expect(http.get(request(),undefined,30001)).rejects.toThrow('maximum 30');expect(calls).toBe(0);
});
test('stage observation contains only fixed labels/states/relative times, never request identifiers',async()=>{
  const r=request(),http=new MbHttp(async q=>response(q),new RateGate());const p=http.get(r);await vi.advanceTimersByTimeAsync(0);await p;
  const o=http.evidence[0]!.observation,text=JSON.stringify(o);
  expect(text).not.toContain(r.url);expect(text).not.toMatch(/https:|sha256|toc|file|releaseId/);
  expect(o.events.map(e=>e.stage)).toEqual(['preflight-start','preflight-complete','transport-start','response-observed','closure-confirmed','postflight-start','postflight-complete','persistence-start','persistence-complete','settled']);
});

test('two-step candidate lookup waits for slow local storage before detail, without a second-request timeout',async()=>{
  const f=metadataFixture();let saved=0,calls=0;
  const client=new MusicBrainzCandidates(async r=>{
    if(++calls===2)expect(saved).toBe(1);
    await delay(40);const bytes=Buffer.from(JSON.stringify(r.kind==='exact-discid'?f.lookup:f.release));
    return {status:200,url:r.url,headers:{'content-type':'application/json'},body:(async function*(){yield bytes;})()};
  },new RateGate(),async()=>{await delay(6001);saved++;},{preflight:async()=>delay(6001),postflight:async()=>delay(6001),persistObservation:async()=>delay(6001)});
  const p=client.lookup(f.toc,undefined,50);await vi.advanceTimersByTimeAsync(50000);const result=await p;
  expect(result.resolution.status).toBe('resolved');expect(calls).toBe(2);expect(saved).toBe(2);expect(result.ioUncertain).toBe(false);
});

test('default thirty-second HTTP budget accepts a twenty-second response without retry',async()=>{
  let calls=0;const http=new MbHttp(async r=>{calls++;await delay(20000);return response(r);},new RateGate());
  const p=http.get(request());await vi.advanceTimersByTimeAsync(20001);
  expect((await p).status).toBe(200);expect(calls).toBe(1);expect(http.evidence[0]!.observation.closure).toBe('confirmed');
});
test('default thirty-second budget includes slow body EOF, not only response headers',async()=>{
  const http=new MbHttp(async r=>({...response(r),body:(async function*(){await delay(29999);yield Buffer.from('{}');})()}),new RateGate());
  const p=http.get(request());await vi.advanceTimersByTimeAsync(29999);expect((await p).status).toBe(200);
});
test('thirty-second timeout retains unknown closure and never automatically retries',async()=>{
  let calls=0;const http=new MbHttp(async()=>{calls++;return new Promise(()=>{});},new RateGate());
  const p=http.get(request()).catch(e=>e);await vi.advanceTimersByTimeAsync(30251);
  expect(await p).toMatchObject({uncertain:true});expect(calls).toBe(1);expect(http.evidence[0]!.observation.closure).toBe('unknown');
});
test('two near-limit HTTP responses plus local guards/storage and rate gap fit the shared 120-second budget',async()=>{
  const f=metadataFixture(),parent=new AbortController(),deadline=setTimeout(()=>parent.abort('deadline'),120000),at:number[]=[];
  const client=new MusicBrainzCandidates(async r=>{
    at.push(performance.now());await delay(29000);const b=Buffer.from(JSON.stringify(r.kind==='exact-discid'?f.lookup:f.release));
    return {...response(r),body:(async function*(){yield b;})()};
  },new RateGate(),async()=>delay(5000),{preflight:async()=>delay(8000),postflight:async()=>delay(1000),persistObservation:async()=>delay(500)});
  const p=client.lookup(f.toc,parent.signal);await vi.advanceTimersByTimeAsync(90000);const result=await p;clearTimeout(deadline);
  expect(result.resolution.status).toBe('resolved');expect(result.ioUncertain).toBe(false);expect(at).toHaveLength(2);
  expect(at[1]!-at[0]!).toBeGreaterThanOrEqual(29000+1100);expect(result.evidence.every(e=>e.observation.persistence==='complete')).toBe(true);
});
test('shared 120-second deadline still rejects two-step work that exceeds local plus HTTP allowance',async()=>{
  const f=metadataFixture(),parent=new AbortController();setTimeout(()=>parent.abort('deadline'),120000);let calls=0;
  const client=new MusicBrainzCandidates(async r=>{calls++;await delay(29000);const b=Buffer.from(JSON.stringify(r.kind==='exact-discid'?f.lookup:f.release));return {...response(r),body:(async function*(){yield b;})()};},new RateGate(),async()=>delay(5000),
    {preflight:async()=>delay(30000),postflight:async()=>delay(5000),persistObservation:async()=>delay(1000)});
  const p=client.lookup(f.toc,parent.signal);await vi.advanceTimersByTimeAsync(120251);const result=await p;
  expect(result.resolution.status).toBe('unavailable');expect(result.ioUncertain).toBe(true);expect(calls).toBe(2);
  await vi.advanceTimersByTimeAsync(40000);expect(result.resolution.status).toBe('unavailable');expect(calls).toBe(2);
});
