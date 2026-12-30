import {expect,test} from 'vitest';
import {proveRestart,validateBoot,cooldownMs,proveWait,windowsBootProbe,type BootObservation,type BootCheckpoint} from '../src/metadata/restart-proof.js';
import {normalProcess} from './helpers.js';
const p='a'.repeat(64);
function fixture(){
  const boot:BootObservation={bootMs:100000,observedMs:200000,uptimeMs:100000,startRecord:200,bootRecord:201,bootType:0,clockChanges:0,logComplete:true,priorStartRecord:10,priorStartMs:1000};
  const previous:BootCheckpoint={startRecord:10,bootRecord:11,bootMs:1000,observedMs:10000,controllerMs:2000,endedMs:5000,inventoryPin:p,trusted:true,clockState:'verified',bootType:0};
  return {boot,previous};
}
test('new full boot plus reviewed old checkpoint proves old-boot stop, never prior write durability',()=>{
  const {boot,previous}=fixture();expect(proveRestart(boot,previous,p)).toEqual({priorBootStopped:true,writesDurable:false});
});
test.each(['fast-startup','hibernate','same-boot','clock-event','clock-drift','missing-log','lost-old-record','old-record-mismatch','untrusted-checkpoint','wrong-inventory','controller-after-end','end-after-checkpoint','controller-before-boot','old-clock-unknown','old-fast-startup'])('restart fails closed: %s',kind=>{
  const {boot,previous}=fixture();
  if(kind==='fast-startup')boot.bootType=1;if(kind==='hibernate')boot.bootType=2;
  if(kind==='same-boot'){boot.startRecord=10;boot.bootRecord=11;}
  if(kind==='clock-event')boot.clockChanges=1;if(kind==='clock-drift')boot.uptimeMs+=3000;
  if(kind==='missing-log')boot.logComplete=false;if(kind==='lost-old-record')boot.priorStartRecord=0;
  if(kind==='old-record-mismatch')boot.priorStartMs=2000;if(kind==='untrusted-checkpoint')previous.trusted=false;
  if(kind==='wrong-inventory')previous.inventoryPin='b'.repeat(64);
  if(kind==='controller-after-end')previous.controllerMs=6000;if(kind==='end-after-checkpoint')previous.endedMs=11000;
  if(kind==='controller-before-boot')previous.controllerMs=999;if(kind==='old-clock-unknown')previous.clockState='unknown';if(kind==='old-fast-startup')previous.bootType=1;
  expect(()=>proveRestart(boot,previous,p)).toThrow();
});
test('known rate and Retry-After are honored, unknown bound is not guessed',()=>{
  const {boot}=fixture();expect(cooldownMs(boot,{notBeforeMs:0,retryAfterUntilMs:null,retryAfterBoundKnown:true})).toBe(60000);
  expect(cooldownMs(boot,{notBeforeMs:300000,retryAfterUntilMs:400000,retryAfterBoundKnown:true})).toBe(200000);
  expect(()=>cooldownMs(boot,{notBeforeMs:0,retryAfterUntilMs:null,retryAfterBoundKnown:false})).toThrow();
});
test.each(['short','boot-change','forward-wall','backward-mono'])('new-boot monotonic cooldown rejects %s',kind=>{
  const start={bootRecord:201,wallMs:200000,monoMs:0},end={bootRecord:201,wallMs:260000,monoMs:60000};
  if(kind==='short')end.monoMs=59999;if(kind==='boot-change')end.bootRecord=202;
  if(kind==='forward-wall')end.wallMs+=1000;if(kind==='backward-mono')end.monoMs=-1;
  expect(()=>proveWait(start,end,60000)).toThrow();
});
test('current boot wait accepts stable samples without rewriting historical unknown states',()=>{
  const history={wire:'unknown',http:'unknown',clock:'unknown'},before=JSON.stringify(history);
  proveWait({bootRecord:201,wallMs:200000,monoMs:100},{bootRecord:201,wallMs:260000,monoMs:60100},60000);
  expect(JSON.stringify(history)).toBe(before);
});
test('Windows probe is tested through fake runner only, with bounded read-only fixed script',async()=>{
  const {boot}=fixture();let script='';
  const b=await windowsBootProbe(async o=>{
    expect(o.timeoutMs).toBe(5000);script=Buffer.from(o.args.at(-1)!,'base64').toString('utf16le');
    return {...normalProcess,stdout:JSON.stringify(boot),stderr:''};
  },10,new AbortController().signal);
  expect(b).toEqual(boot);expect(script).toContain('Get-CimInstance');expect(script).toContain('EventRecordID=10');
  expect(script).not.toMatch(/Restart-|Stop-|Set-|Remove-|Add-Type|Invoke-Web/);
});
test.each(['failure','unknown-close','malformed','extra','hybrid'])('fake boot port rejects %s',async kind=>{
  const {boot}=fixture();if(kind==='hybrid')boot.bootType=1;
  await expect(windowsBootProbe(async()=>({...normalProcess,stdout:kind==='malformed'?'{':JSON.stringify(kind==='extra'?{...boot,extra:true}:boot),stderr:'',
    ...(kind==='failure'?{code:1}:{}),...(kind==='unknown-close'?{safeToReleaseLock:false}:{})}),10,new AbortController().signal)).rejects.toThrow();
});
test('invalid prior record never invokes native runner',async()=>{
  let called=false;await expect(windowsBootProbe(async()=>{called=true;return normalProcess;},-1,new AbortController().signal)).rejects.toThrow();expect(called).toBe(false);
  expect(()=>validateBoot({...fixture().boot,bootMs:NaN})).toThrow();
});
test('cancelled fake boot probe never starts or accepts a query',async()=>{
  const c=new AbortController();c.abort();let called=false;
  await expect(windowsBootProbe(async()=>{called=true;return normalProcess;},10,c.signal)).rejects.toThrow();expect(called).toBe(false);
  const d=new AbortController();await expect(windowsBootProbe(async()=>{d.abort();return {...normalProcess,stdout:JSON.stringify(fixture().boot),stderr:''};},10,d.signal)).rejects.toThrow();
});
