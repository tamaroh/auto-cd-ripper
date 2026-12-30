import {readFile,lstat,open} from 'node:fs/promises';import path from 'node:path';
import {plain,digest} from './private-store.js';import {strictJson} from './http.js';
import {bindInput,assertUnchanged,snapshot,type FileSnapshot} from './input.js';
import {scanLegacy,manifestPin,type LegacyManifest} from './recovery-journal.js';
import {validateBootIdentity,proveWait,type BootObservation} from './restart-proof.js';
import type {ReadOnlyRootGuard} from './legacy-checkpoint.js';
import type {ProcessRunner} from '../process.js';

export const OBSERVATION_CHECKPOINT='observation-checkpoint-v1.json';
export interface ObservationSample {boot:BootObservation;clock:{instance:string;wallMs:number;monoMs:number;uptimeMs:number;lastClockChangeRecord:number}}
export interface ObservationBinding {manifest:LegacyManifest;requestFile:string;requestSHA256:string;sourceBindingPin:string}
export interface ObservationPorts {
  guard:ReadOnlyRootGuard;
  observe(signal:AbortSignal,previousStartRecord:number|null):Promise<ObservationSample>;
  owners(signal:AbortSignal):Promise<{otherOwners:false;pendingWrites:0}>;
}
interface Payload {version:1;kind:'inventory-observation';executable:false;binding:ObservationBinding;first:ObservationSample;last:ObservationSample;historicalTrialBoot:'unknown';historicalClock:'unknown'}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const pin=(v:unknown)=>{if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))throw Error('Observation pin required');};
const integer=(v:unknown)=>{if(!Number.isSafeInteger(v)||Number(v)<0)throw Error('Invalid observation count/time');};
async function step<T>(signal:AbortSignal,work:()=>Promise<T>):Promise<T>{
  signal.throwIfAborted();let cancel=()=>{};
  const stopped=new Promise<never>((_,reject)=>{cancel=()=>reject(Error('Observation cancelled/deadline'));signal.addEventListener('abort',cancel,{once:true});});
  try{const value=await Promise.race([work(),stopped]);signal.throwIfAborted();return value;}finally{signal.removeEventListener('abort',cancel);}
}
function sample(s:ObservationSample):void {
  if(!s||Object.keys(s).sort().join()!=='boot,clock'||Object.keys(s.clock).sort().join()!=='instance,lastClockChangeRecord,monoMs,uptimeMs,wallMs')throw Error('Observation schema');
  validateBootIdentity(s.boot);pin(s.clock.instance);[s.clock.wallMs,s.clock.monoMs,s.clock.uptimeMs,s.clock.lastClockChangeRecord].forEach(integer);
  if(s.boot.observedMs!==s.clock.wallMs||s.boot.uptimeMs!==s.clock.uptimeMs||(s.boot.clockChanges===0)!==(s.clock.lastClockChangeRecord===0)||s.clock.lastClockChangeRecord!==0&&s.clock.lastClockChangeRecord<=s.boot.startRecord)throw Error('Anchor/boot mismatch');
}
function sameBoot(a:ObservationSample,b:ObservationSample):void {
  sample(a);sample(b);
  if(a.boot.startRecord!==b.boot.startRecord||a.boot.bootRecord!==b.boot.bootRecord||a.boot.bootMs!==b.boot.bootMs||a.boot.priorStartRecord!==b.boot.priorStartRecord||a.boot.priorStartMs!==b.boot.priorStartMs||a.clock.instance!==b.clock.instance||
    a.clock.lastClockChangeRecord!==b.clock.lastClockChangeRecord||a.boot.clockChanges!==b.boot.clockChanges)throw Error('Boot/clock anchor changed');
  const mono=b.clock.monoMs-a.clock.monoMs,wall=b.clock.wallMs-a.clock.wallMs,up=b.clock.uptimeMs-a.clock.uptimeMs;
  if(mono<0||wall<0||up<0||Math.abs(wall-mono)>250||Math.abs(up-mono)>2000)throw Error('New observation clock discontinuous');
}
function payload(binding:ObservationBinding,first:ObservationSample,last:ObservationSample):Payload {
  sameBoot(first,last);if(last.clock.monoMs<=first.clock.monoMs||first.boot.priorStartRecord!==0||last.boot.priorStartRecord!==0||first.boot.priorStartMs!==0||last.boot.priorStartMs!==0)throw Error('Two increasing initial observations required');
  return {version:1,kind:'inventory-observation',executable:false,binding,first,last,historicalTrialBoot:'unknown',historicalClock:'unknown'};
}
async function inspect(root:string,b:ObservationBinding,p:ObservationPorts,signal:AbortSignal){
  await step(signal,()=>p.guard(root,signal));await plain(root);pin(b.requestSHA256);pin(b.sourceBindingPin);
  const relative=path.relative(root,b.requestFile).split(path.sep).join('/');
  if(!b.manifest.files.some(f=>f.file===relative&&f.sha256===b.requestSHA256)||relative.startsWith('../')||path.isAbsolute(relative))throw Error('Fixed in-root request required');
  const current=await scanLegacy(root,b.manifest.roles,signal,false,true,true);
  if(!same(current,b.manifest))throw Error('Observed legacy inventory changed');
  const input=await bindInput(b.requestFile,b.requestSHA256,signal);
  if(digest(JSON.stringify(input.files))!==b.sourceBindingPin)throw Error('Independent source binding changed');
  return input;
}
const fileIdentity=(s:Awaited<ReturnType<typeof lstat>>)=>({device:String(s.dev),inode:String(s.ino),birth:String(s.birthtimeMs)});
async function read(root:string,b:ObservationBinding,p:ObservationPorts,expected:FileSnapshot|undefined,signal:AbortSignal){
  const input=await inspect(root,b,p,signal),file=path.join(root,OBSERVATION_CHECKPOINT),before=await snapshot(file,signal);
  if(before.bytes>262144||expected&&!same(before,expected))throw Error('Checkpoint identity/pin changed');
  const record=strictJson(await readFile(file,{signal})) as {version:number;kind:string;executable:boolean;identity:unknown;payload:Payload;payloadSHA256:string};
  if(!record||Object.keys(record).sort().join()!=='executable,identity,kind,payload,payloadSHA256,version'||record.version!==1||record.kind!=='observed-inventory-checkpoint'||record.executable!==false||!same(record.identity,fileIdentity(await lstat(file))))throw Error('Observation record schema/identity');
  const value=record.payload;
  if(!value||!same(value.binding,b)||!same(value,payload(b,value.first,value.last))||record.payloadSHA256!==digest(JSON.stringify(value)))throw Error('Checkpoint payload/pin');
  await assertUnchanged(input,signal);if(!same(before,await snapshot(file,signal)))throw Error('Checkpoint changed during read');
  return {value,checkpointSnapshot:before};
}
/** Only explicit injected ports, no CLI. One exclusive new file; no overwrite/delete/ACL or journal operations. */
export async function prepareObservationCheckpoint(root:string,binding:ObservationBinding,ports:ObservationPorts,signal:AbortSignal){
  if(!ports||typeof ports.guard!=='function'||typeof ports.observe!=='function'||typeof ports.owners!=='function')throw Error('Explicit observation ports required');
  signal=AbortSignal.any([signal,AbortSignal.timeout(120000)]);const b=structuredClone(binding),file=path.join(root,OBSERVATION_CHECKPOINT);
  try{await lstat(file);throw Error('Checkpoint already exists or is partial');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  const initial=await inspect(root,b,ports,signal),first=await step(signal,()=>ports.observe(signal,null));sample(first);
  const again=await inspect(root,b,ports,signal),last=await step(signal,()=>ports.observe(signal,null)),value=payload(b,first,last);
  if(Buffer.byteLength(JSON.stringify(value))>240000)throw Error('Observation payload limit');
  await assertUnchanged(initial,signal);await assertUnchanged(again,signal);await inspect(root,b,ports,signal);signal.throwIfAborted();
  const h=await open(file,'wx',0o600);
  try{const record={version:1,kind:'observed-inventory-checkpoint',executable:false,identity:fileIdentity(await h.stat()),payload:value,payloadSHA256:digest(JSON.stringify(value))};await h.writeFile(JSON.stringify(record)+'\n');await h.sync();}finally{await h.close();}
  signal.throwIfAborted();return read(root,b,ports,undefined,signal);
}
/** Full Restart ends owners existing before observation; NEVER proves old-trial boot, historical clocks or durable old writes. */
export function proveObservationRestart(value:Payload,current:ObservationSample,inventoryPin:string,sourceBindingPin:string){
  sample(current);payload(value.binding,value.first,value.last);
  const old=value.last.boot,b=current.boot;
  if(value.historicalTrialBoot!=='unknown'||value.historicalClock!=='unknown'||manifestPin(value.binding.manifest)!==inventoryPin||value.binding.sourceBindingPin!==sourceBindingPin||
    b.startRecord<=old.startRecord||b.bootRecord<=old.bootRecord||b.priorStartRecord!==old.startRecord||b.priorStartMs!==old.bootMs||current.clock.instance===value.last.clock.instance)throw Error('Full Restart/checkpoint association missing');
  return {ownersBeforeObservationStopped:true,writesDurable:false,historicalTrialBoot:'unknown',historicalClock:'unknown',executable:false} as const;
}
/** Read-only post-Restart validation, with fresh owner attestation and a new clock anchor. No HTTP grant. */
export async function readAfterObservationRestart(root:string,binding:ObservationBinding,checkpointPin:FileSnapshot,ports:ObservationPorts,signal:AbortSignal){
  signal=AbortSignal.any([signal,AbortSignal.timeout(120000)]);const b=structuredClone(binding),r=await read(root,b,ports,checkpointPin,signal);
  const first=await step(signal,()=>ports.observe(signal,r.value.last.boot.startRecord)),proof=proveObservationRestart(r.value,first,manifestPin(b.manifest),b.sourceBindingPin);
  const owners=await step(signal,()=>ports.owners(signal));if(!same(owners,{otherOwners:false,pendingWrites:0}))throw Error('New boot owners/writes not proven');
  await inspect(root,b,ports,signal);const last=await step(signal,()=>ports.observe(signal,r.value.last.boot.startRecord));sameBoot(first,last);proveObservationRestart(r.value,last,manifestPin(b.manifest),b.sourceBindingPin);
  if(!same(await step(signal,()=>ports.owners(signal)),owners))throw Error('New owners appeared');await read(root,b,ports,checkpointPin,signal);
  return {proof,newClockAnchor:last,checkpointSnapshot:r.checkpointSnapshot,executable:false as const};
}
export function proveObservedHour(start:ObservationSample,end:ObservationSample,known:{notBeforeMs:number;retryAfterUntilMs:number|null;clock:'verified';explicitBlock:false;knownInstructionsComplete:true}){
  sameBoot(start,end);integer(known.notBeforeMs);if(known.retryAfterUntilMs!==null)integer(known.retryAfterUntilMs);
  if(known.clock!=='verified'||known.explicitBlock!==false||known.knownInstructionsComplete!==true||start.clock.wallMs<Math.max(known.notBeforeMs,known.retryAfterUntilMs??0))throw Error('Known server instructions not satisfied');
  proveWait({bootRecord:start.boot.bootRecord,wallMs:start.clock.wallMs,monoMs:start.clock.monoMs},{bootRecord:end.boot.bootRecord,wallMs:end.clock.wallMs,monoMs:end.clock.monoMs},3600000);
  return {waitProven:true,unknownHeaderExpiryProven:false,executable:false} as const;
}

/** Read-only fixed OS probe, explicit runner/instance injection only. No default live entry or owner attestation. */
export function windowsObservationSampler(runner:ProcessRunner,instance:string):ObservationPorts['observe']{
  pin(instance);
  return async(signal,previousStartRecord)=>{
    signal.throwIfAborted();
    if(previousStartRecord!==null){integer(previousStartRecord);if(previousStartRecord<=0)throw Error('Prior record identity required');}
    const script=`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
try {
 $os=Get-CimInstance Win32_OperatingSystem
 $start=Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-Kernel-General';Id=12} -MaxEvents 1
 $boot=Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-Kernel-Boot';Id=27} -MaxEvents 1
 ${previousStartRecord===null?'$old=$start':`$old=Get-WinEvent -LogName System -FilterXPath '*[System[EventRecordID=${previousStartRecord}]]' -MaxEvents 1`}
 $first=Get-WinEvent -LogName System -Oldest -MaxEvents 1
 $query='*[System[Provider[@Name="Microsoft-Windows-Kernel-General"] and EventID=1 and EventRecordID > '+$start.RecordId+']]'
 $changes=@();try {$changes=@(Get-WinEvent -LogName System -FilterXPath $query -MaxEvents 1)}catch{if($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*'){throw}}
 [xml]$sx=$start.ToXml();[xml]$ox=$old.ToXml();[xml]$bx=$boot.ToXml()
 $st=@($sx.Event.EventData.Data|Where-Object Name -eq 'StartTime');$ot=@($ox.Event.EventData.Data|Where-Object Name -eq 'StartTime');$bt=@($bx.Event.EventData.Data|Where-Object Name -eq 'BootType')
 if($st.Count -ne 1 -or $ot.Count -ne 1 -or $bt.Count -ne 1 -or $old.ProviderName -ne 'Microsoft-Windows-Kernel-General' -or $old.Id -ne 12){throw 'schema'}
 function millis($v){([DateTimeOffset]::Parse($v).ToUniversalTime()).ToUnixTimeMilliseconds()}
 $bootMs=millis $st[0].'#text'
 if([Math]::Abs((millis ($os.LastBootUpTime.ToUniversalTime().ToString('o')))-$bootMs) -gt 2000 -or [Math]::Abs((millis ($boot.TimeCreated.ToUniversalTime().ToString('o')))-$bootMs) -gt 60000){throw 'association'}
 $type=$bt[0].'#text';if($type -notmatch '^(0x)?[0-9a-fA-F]+$'){throw 'type'}
 $up=Get-CimInstance Win32_PerfFormattedData_PerfOS_System;$uptime=[long]$up.SystemUpTime*1000
 $mono=[long][Math]::Floor([Diagnostics.Stopwatch]::GetTimestamp()*1000.0/[Diagnostics.Stopwatch]::Frequency);$wall=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
 $lastChange=if($changes.Count -gt 0){[long]$changes[0].RecordId}else{0}
 [ordered]@{boot=[ordered]@{bootMs=$bootMs;observedMs=$wall;uptimeMs=$uptime;startRecord=[long]$start.RecordId;bootRecord=[long]$boot.RecordId;bootType=[Convert]::ToInt32(($type -replace '^0x',''),16);clockChanges=$changes.Count;logComplete=($first.RecordId -le ${previousStartRecord??'$start.RecordId'});priorStartRecord=${previousStartRecord===null?'0':'[long]$old.RecordId'};priorStartMs=${previousStartRecord===null?'0':"(millis $ot[0].'#text')"}};clock=[ordered]@{instance='${instance}';wallMs=$wall;monoMs=$mono;uptimeMs=$uptime;lastClockChangeRecord=$lastChange}}|ConvertTo-Json -Depth 4 -Compress
}catch{exit 1}`;
    const r=await runner({executable:'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',args:['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],signal,timeoutMs:30000,isolateConsole:false});
    signal.throwIfAborted();
    if(r.code!==0||r.error||r.termination!=='none'||r.processState!=='exited'||!r.safeToReleaseLock||!r.drainComplete||r.stderr.trim()||Buffer.byteLength(r.stdout)>4096)throw Error('Observation unavailable');
    const s=strictJson(Buffer.from(r.stdout)) as ObservationSample;sample(s);
    if(s.clock.instance!==instance||previousStartRecord===null&&(s.boot.priorStartRecord!==0||s.boot.priorStartMs!==0)||previousStartRecord!==null&&(s.boot.priorStartRecord!==previousStartRecord||s.boot.priorStartMs<=0))throw Error('Observation instance/prior-record mismatch');return s;
  };
}
