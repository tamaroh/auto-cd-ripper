import {EventEmitter} from 'node:events';
import type {ClientRequest,IncomingMessage} from 'node:http';
import type {RequestOptions} from 'node:https';
import {checkServerIdentity,rootCertificates} from 'node:tls';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {musicBrainzHttps,type HttpsRequestPort} from '../src/metadata/https.js';
import {MbHttp,RateGate,MB_MAX_BYTES,exactRequest,releaseRequest,type MbRequest} from '../src/metadata/http.js';
import {metadataFixture,fakeId} from './metadata-helpers.js';
import {boundedGetTrial} from '../src/metadata/authorized.js';

// Event-only owned-resource doubles: no net.Socket, DNS, listener or https.request is created.
class Owner extends EventEmitter {
  destroys=0; closed=false; closes=true;
  destroy(){this.destroys++;if(this.closes&&!this.closed){this.closed=true;queueMicrotask(()=>this.emit('close'));}return this;}
}
class Socket extends Owner {encrypted=true;authorized=true;}
class Response extends Owner {
  statusCode=200;complete=false;rawTrailers:string[]=[];
  rawHeaders=['Content-Type','application/json','Content-Length','2'];
  constructor(readonly socket:Socket){super();}
  eof(bytes=Buffer.from('{}')){this.emit('data',bytes);this.complete=true;this.emit('end');}
}
function harness(action:(h:Harness)=>void= h=>h.res.eof()) {
  const socket=new Socket(),res=new Response(socket),req=new Owner();
  const h={socket,res,req,calls:[] as RequestOptions[],endArgs:[] as unknown[][],action};
  Object.assign(req,{end:(...args:unknown[])=>{h.endArgs.push(args);queueMicrotask(()=>{
    req.emit('socket',socket);callback(res as unknown as IncomingMessage);h.action(h);
  });}});
  let callback:(r:IncomingMessage)=>void;
  const port:HttpsRequestPort=(options,cb)=>{h.calls.push(options);callback=cb;return req as unknown as ClientRequest;};
  return {...h,port};
}
type Harness={socket:Socket;res:Response;req:Owner;calls:RequestOptions[];endArgs:unknown[][]};
const plan=()=>exactRequest(metadataFixture().identity.id);
beforeEach(()=>vi.useFakeTimers());
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});

test.each(['disc','release'])('fixed %s options and complete body are exposed only after three close events',async kind=>{
  const h=harness(),p=kind==='disc'?plan():releaseRequest(fakeId(1));
  const result=await musicBrainzHttps(h.port)(p,new AbortController().signal);
  expect(result.url).toBe(p.url);expect(result.status).toBe(200);
  const chunks=[];for await(const chunk of result.body)chunks.push(chunk);expect(Buffer.concat(chunks).toString()).toBe('{}');
  expect([h.req.closed,h.res.closed,h.socket.closed]).toEqual([true,true,true]);expect(h.endArgs).toEqual([[]]);
  const options=h.calls[0]!;
  expect(options).toMatchObject({protocol:'https:',hostname:'musicbrainz.org',port:443,servername:'musicbrainz.org',method:'GET',
    path:new URL(p.url).pathname+new URL(p.url).search,rejectUnauthorized:true,minVersion:'TLSv1.2',insecureHTTPParser:false,
    maxHeaderSize:16384,joinDuplicateHeaders:false});
  expect(options.checkServerIdentity).toBe(checkServerIdentity);expect(options.ca).toEqual([...rootCertificates]);
  expect(options.headers).toEqual({...p.headers,Host:'musicbrainz.org',Connection:'close'});
  const agent=options.agent as unknown as {options:Record<string,unknown>};
  expect(agent.options).toMatchObject({keepAlive:false,maxCachedSessions:0,proxyEnv:{}});
  for(const key of ['auth','body','socketPath','createConnection','lookup','cert','key','pfx','session'])expect(options).not.toHaveProperty(key);
});

test('no pooling or proxy/TLS environment fallback; importing/factory construction does not send',async()=>{
  for(const key of ['HTTPS_PROXY','HTTP_PROXY','https_proxy','NODE_USE_ENV_PROXY','NODE_TLS_REJECT_UNAUTHORIZED'])vi.stubEnv(key,'invalid-test-value');
  const h=harness(),other=harness();let count=0;
  const transport=musicBrainzHttps((o,cb)=>(count++===0?h.port:other.port)(o,cb));expect(h.calls).toHaveLength(0);
  await transport(plan(),new AbortController().signal);await transport(plan(),new AbortController().signal);
  expect(count).toBe(2);expect(h.calls[0]!.agent).not.toBe(other.calls[0]!.agent);
  expect(other.calls[0]!.rejectUnauthorized).toBe(true);
  expect((other.calls[0]!.agent as unknown as {options:Record<string,unknown>}).options.proxyEnv).toEqual({});
});

test.each(['host','port','method','headers','path','auth','body','proxy'])('send-boundary rejects forged %s before injected port',async kind=>{
  const h=harness(),p={...plan()};
  if(kind==='host')p.url=p.url.replace('musicbrainz.org','example.invalid');
  if(kind==='port')p.url=p.url.replace('.org/','.org:8443/');
  if(kind==='method')Object.assign(p,{method:'POST'});
  if(kind==='headers')p.headers={...p.headers,Cookie:'invented'};
  if(kind==='path')p.url+='&extra=1';
  if(['auth','body','proxy'].includes(kind))Object.assign(p,{[kind]:'invented'});
  await expect(musicBrainzHttps(h.port)(p as MbRequest,new AbortController().signal)).rejects.toThrow();
  expect(h.calls).toHaveLength(0);
});

test.each(['redirect','duplicate','odd','count','name','value','compression','size','framing','mime','unauthorized','unencrypted','other-socket'])('rejects %s response, closes all owners; never follows',async kind=>{
  const h=harness(h=>h.res.eof());
  if(kind==='redirect'){h.res.statusCode=302;h.res.rawHeaders.push('Location','https://example.invalid/');}
  if(kind==='duplicate')h.res.rawHeaders.push('content-TYPE','application/json');
  if(kind==='odd')h.res.rawHeaders.push('odd');
  if(kind==='count')h.res.rawHeaders=Array(66).fill('x');
  if(kind==='name')h.res.rawHeaders.push('bad name','x');
  if(kind==='value')h.res.rawHeaders.push('x-test','\r\n');
  if(kind==='compression')h.res.rawHeaders.push('Content-Encoding','gzip');
  if(kind==='size')h.res.rawHeaders[3]=String(MB_MAX_BYTES+1);
  if(kind==='framing')h.res.rawHeaders.push('Transfer-Encoding','chunked');
  if(kind==='mime')h.res.rawHeaders[1]='text/html';
  if(kind==='unauthorized')h.socket.authorized=false;
  if(kind==='unencrypted')h.socket.encrypted=false;
  if(kind==='other-socket')Object.assign(h.res,{socket:new Socket()});
  await expect(musicBrainzHttps(h.port)(plan(),new AbortController().signal)).rejects.toThrow();
  expect(h.calls).toHaveLength(1);expect(h.req.closed&&h.res.closed&&h.socket.closed).toBe(true);
});

test.each(['overflow','partial','incomplete','length','trailer','request-error','response-error','socket-error'])('rejects %s at body/lifecycle boundary',async kind=>{
  const h=harness(h=>{
    if(kind==='overflow')h.res.emit('data',Buffer.alloc(MB_MAX_BYTES+1));
    if(kind==='partial'){h.res.emit('data',Buffer.from('{'));h.res.destroy();}
    if(kind==='incomplete'){h.res.emit('data',Buffer.from('{}'));h.res.emit('end');}
    if(kind==='length')h.res.eof(Buffer.from('{'));
    if(kind==='trailer'){h.res.rawTrailers=['x-test','x'];h.res.eof();}
    if(kind==='request-error')h.req.emit('error',new Error('invented'));
    if(kind==='response-error')h.res.emit('error',new Error('invented'));
    if(kind==='socket-error')h.socket.emit('error',new Error('invented'));
  });
  await expect(musicBrainzHttps(h.port)(plan(),new AbortController().signal)).rejects.toThrow();
  expect(h.req.closed&&h.res.closed&&h.socket.closed).toBe(true);
});

test('abort before start does not call port; abort in body closes all resources',async()=>{
  const c=new AbortController();c.abort();const before=harness();
  await expect(musicBrainzHttps(before.port)(plan(),c.signal)).rejects.toThrow();expect(before.calls).toHaveLength(0);
  const during=new AbortController(),h=harness(h=>{h.res.emit('data',Buffer.from('{'));during.abort();});
  await expect(musicBrainzHttps(h.port)(plan(),during.signal)).rejects.toMatchObject({uncertain:false});
  expect(h.req.closed&&h.res.closed&&h.socket.closed).toBe(true);
});

test('EOF waits for closure and cancel during that wait never returns a response',async()=>{
  const h=harness();h.socket.closes=false;const c=new AbortController();let returned=false;
  const promise=musicBrainzHttps(h.port)(plan(),c.signal).then(v=>{returned=true;return v;});
  const assertion=expect(promise).rejects.toMatchObject({uncertain:true});
  await vi.advanceTimersByTimeAsync(0);expect(returned).toBe(false);c.abort();
  await vi.advanceTimersByTimeAsync(250);await assertion;expect(returned).toBe(false);
});

test.each(['request','response','socket'])('EOF with missing %s close is bounded and marked uncertain',async owner=>{
  const h=harness();(owner==='request'?h.req:owner==='response'?h.res:h.socket).closes=false;
  const promise=musicBrainzHttps(h.port)(plan(),new AbortController().signal);
  const assertion=expect(promise).rejects.toMatchObject({uncertain:true});
  await vi.advanceTimersByTimeAsync(250);await assertion;
});

test('absolute deadline covers response stall and bounded close confirmation',async()=>{
  const h=harness(()=>{});h.socket.closes=false;
  const p=musicBrainzHttps(h.port)(plan(),new AbortController().signal);
  const assertion=expect(p).rejects.toMatchObject({uncertain:true,message:'HTTPS absolute deadline'});
  await vi.advanceTimersByTimeAsync(30250);await assertion;expect(h.req.destroys).toBeGreaterThan(0);
});

test('unknown closure blocks subsequent MbHttp gate request without another port call',async()=>{
  const h=harness();h.socket.closes=false;
  const http=new MbHttp(musicBrainzHttps(h.port),new RateGate());
  const assertion=expect(http.get(plan())).rejects.toMatchObject({uncertain:true});
  await vi.advanceTimersByTimeAsync(250);await assertion;
  await expect(http.get(plan())).rejects.toThrow('Previous I/O closure unknown');expect(h.calls).toHaveLength(1);
});

test('complete synthetic response passes existing MbHttp bounded parser',async()=>{
  const h=harness();const result=await new MbHttp(musicBrainzHttps(h.port),new RateGate()).get(plan());
  expect(result).toEqual({status:200,value:{}});
});

test('EOF is not accepted until delayed socket close; observed close completes without waiting for deadline',async()=>{
  const h=harness();h.socket.closes=false;let done=false;
  const p=musicBrainzHttps(h.port)(plan(),new AbortController().signal).then(r=>{done=true;return r;});
  await vi.advanceTimersByTimeAsync(100);expect(done).toBe(false);
  h.socket.emit('close');await p;expect(done).toBe(true);expect(vi.getTimerCount()).toBe(0);
});

test.each([404,429,503])('allowed HTTP %s is returned without follow/retry',async status=>{
  const h=harness();h.res.statusCode=status;h.res.rawHeaders.push('Retry-After','60');
  const result=await musicBrainzHttps(h.port)(plan(),new AbortController().signal);
  expect(result.status).toBe(status);expect(h.calls).toHaveLength(1);
});

test('abort at EOF still rejects even when every resource subsequently closes',async()=>{
  const c=new AbortController(),h=harness(h=>{h.res.eof();c.abort();});
  await expect(musicBrainzHttps(h.port)(plan(),c.signal)).rejects.toMatchObject({message:'HTTPS aborted',uncertain:false});
});

test('absolute deadline also bounds pre-response/DNS wait; request error before socket is closed',async()=>{
  const req=new Owner();Object.assign(req,{end:()=>{}});
  const port:HttpsRequestPort=()=>req as unknown as ClientRequest;
  const p=musicBrainzHttps(port)(plan(),new AbortController().signal);
  const assertion=expect(p).rejects.toMatchObject({message:'HTTPS absolute deadline',uncertain:false});
  await vi.advanceTimersByTimeAsync(29999);expect(req.closed).toBe(false);
  await vi.advanceTimersByTimeAsync(1);await assertion;expect(req.closed).toBe(true);
});

test('native injected transport accepts a twenty-second body and confirms every owned close',async()=>{
  const h=harness(h=>{setTimeout(()=>h.res.eof(),20000);});
  const p=musicBrainzHttps(h.port)(plan(),new AbortController().signal);await vi.advanceTimersByTimeAsync(20001);
  expect((await p).status).toBe(200);expect([h.req.closed,h.res.closed,h.socket.closed]).toEqual([true,true,true]);expect(h.calls).toHaveLength(1);
});

test('native error with all resources closed reports confirmed closure through the budget wrapper',async()=>{
  const h=harness();h.res.statusCode=302;
  const http=new MbHttp(boundedGetTrial(musicBrainzHttps(h.port)),new RateGate());
  const p=http.get(plan()).catch(e=>e);await vi.advanceTimersByTimeAsync(0);expect(await p).toMatchObject({uncertain:false});
  expect(http.evidence[0]).toMatchObject({status:302,observation:{responseObserved:true,closure:'confirmed',wireState:'unknown'}});
});

test('overall cancel with cooperative native close is not recorded as unknown transport',async()=>{
  const c=new AbortController(),h=harness(()=>c.abort());
  const http=new MbHttp(musicBrainzHttps(h.port),new RateGate());
  const p=http.get(plan(),c.signal).catch(e=>e);await vi.advanceTimersByTimeAsync(0);
  expect(await p).toMatchObject({uncertain:false});expect(http.evidence[0]!.observation.closure).toBe('confirmed');
});
