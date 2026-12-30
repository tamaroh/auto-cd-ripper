import type {ProcessRunner} from '../process.js';
import {strictJson} from './http.js';
export interface BootObservation {
  bootMs:number;observedMs:number;uptimeMs:number;startRecord:number;bootRecord:number;
  bootType:number;clockChanges:number;logComplete:boolean;
  priorStartRecord:number;priorStartMs:number;
}
export interface BootCheckpoint {
  startRecord:number;bootRecord:number;bootMs:number;observedMs:number;
  controllerMs:number;endedMs:number;inventoryPin:string;trusted:boolean;
  clockState:'verified'|'unknown';bootType:number;
}
export interface ClockSample {bootRecord:number;wallMs:number;monoMs:number}
const integer=(v:unknown)=>{if(!Number.isSafeInteger(v)||Number(v)<0)throw Error('Invalid boot/clock value');};
export function validateBoot(b:BootObservation):void {
  validateBootIdentity(b);
  if(b.clockChanges!==0||b.observedMs<=b.bootMs||Math.abs(b.observedMs-b.bootMs-b.uptimeMs)>2000)throw Error('Full boot/clock evidence unavailable');
}
/** Identity only: historical clock changes stay historical; continuity needs a newly measured anchor window. */
export function validateBootIdentity(b:BootObservation):void {
  if(!b||!sameBootKeys(b))throw Error('Unknown boot schema');
  for(const key of ['bootMs','observedMs','uptimeMs','startRecord','bootRecord','bootType','clockChanges','priorStartRecord','priorStartMs'] as const)integer(b[key]);
  if(b.logComplete!==true||b.bootType!==0||b.startRecord<=0||b.bootRecord<=0||b.startRecord===b.bootRecord||b.uptimeMs<=0)throw Error('Full boot identity unavailable');
}
const sameBootKeys=(b:BootObservation)=>Object.keys(b).sort().join()===['bootMs','observedMs','uptimeMs','startRecord','bootRecord','bootType','clockChanges','logComplete','priorStartRecord','priorStartMs'].sort().join();
/** A reviewed pre-shutdown checkpoint, not old PID/file time alone, binds records to the old boot. */
export function proveRestart(b:BootObservation,p:BootCheckpoint,inventoryPin:string):{priorBootStopped:true;writesDurable:false} {
  validateBoot(b);
  for(const n of [p.startRecord,p.bootRecord,p.bootMs,p.observedMs,p.controllerMs,p.endedMs])integer(n);
  if(p.trusted!==true||!/^[a-f0-9]{64}$/.test(p.inventoryPin)||p.inventoryPin!==inventoryPin||p.startRecord<=0||p.bootRecord<=0||
    p.clockState!=='verified'||p.bootType!==0||p.controllerMs<p.bootMs||p.controllerMs>p.endedMs||p.endedMs>p.observedMs||p.bootMs>=p.observedMs||p.observedMs>=b.bootMs||
    b.startRecord<=p.startRecord||b.bootRecord<=p.bootRecord||b.priorStartRecord!==p.startRecord||b.priorStartMs!==p.bootMs)
    throw Error('Old boot/checkpoint/inventory binding unknown');
  return {priorBootStopped:true,writesDurable:false};
}
/** Historical unknown remains unknown. Unknown Retry-After has no guessed finite fallback. */
export function cooldownMs(b:BootObservation,rate:{notBeforeMs:number;retryAfterUntilMs:number|null;retryAfterBoundKnown:boolean}):number {
  validateBoot(b);integer(rate.notBeforeMs);
  if(rate.retryAfterBoundKnown!==true)throw Error('Unbounded historical Retry-After requires review');
  if(rate.retryAfterUntilMs!==null)integer(rate.retryAfterUntilMs);
  return Math.max(60000,rate.notBeforeMs-b.observedMs,(rate.retryAfterUntilMs??0)-b.observedMs);
}
export function proveWait(start:ClockSample,end:ClockSample,waitMs:number):void {
  [start.bootRecord,end.bootRecord,start.wallMs,end.wallMs,start.monoMs,end.monoMs,waitMs].forEach(integer);
  const mono=end.monoMs-start.monoMs,wall=end.wallMs-start.wallMs;
  if(waitMs<1100||start.bootRecord!==end.bootRecord||mono<waitMs||wall<0||Math.abs(mono-wall)>250)throw Error('Cooldown clock changed/not elapsed');
}

/** Explicit injected runner only. Never imported/wired by CLI; this slice NEVER invokes native PowerShell. */
export async function windowsBootProbe(runner:ProcessRunner,previousStartRecord:number|null,signal:AbortSignal):Promise<BootObservation> {
  signal.throwIfAborted();
  if(previousStartRecord!==null){integer(previousStartRecord);if(previousStartRecord<=0)throw Error('Reviewed prior boot record required');}
  const script=`$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
try {
 $os=Get-CimInstance Win32_OperatingSystem
 $up=Get-CimInstance Win32_PerfFormattedData_PerfOS_System
 $start=Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-Kernel-General';Id=12} -MaxEvents 1
 $boot=Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-Kernel-Boot';Id=27} -MaxEvents 1
 ${previousStartRecord===null?'$old=$start':`$old=Get-WinEvent -LogName System -FilterXPath '*[System[EventRecordID=${previousStartRecord}]]' -MaxEvents 1`}
 $first=Get-WinEvent -LogName System -Oldest -MaxEvents 1
 $query='*[System[Provider[@Name="Microsoft-Windows-Kernel-General"] and EventID=1 and EventRecordID > '+$start.RecordId+']]'
 $changes=@();try {$changes=@(Get-WinEvent -LogName System -FilterXPath $query -MaxEvents 1)} catch {if($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*'){throw}}
 [xml]$sx=$start.ToXml();[xml]$ox=$old.ToXml();[xml]$bx=$boot.ToXml()
 $startTime=@($sx.Event.EventData.Data|Where-Object Name -eq 'StartTime')
 $oldTime=@($ox.Event.EventData.Data|Where-Object Name -eq 'StartTime')
 $type=@($bx.Event.EventData.Data|Where-Object Name -eq 'BootType')
 if($startTime.Count -ne 1 -or $oldTime.Count -ne 1 -or $type.Count -ne 1 -or $old.ProviderName -ne 'Microsoft-Windows-Kernel-General' -or $old.Id -ne 12){throw 'schema'}
 function millis($value) {([DateTimeOffset]::Parse($value).ToUniversalTime()).ToUnixTimeMilliseconds()}
 $stamp=millis ($startTime[0].'#text')
 if([Math]::Abs((millis ($os.LastBootUpTime.ToUniversalTime().ToString('o')))-$stamp) -gt 2000 -or [Math]::Abs((millis ($boot.TimeCreated.ToUniversalTime().ToString('o')))-$stamp) -gt 60000){throw 'association'}
 $t=$type[0].'#text';if($t -notmatch '^(0x)?[0-9a-fA-F]+$'){throw 'boot type'}
 [ordered]@{bootMs=$stamp;observedMs=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();uptimeMs=[long]$up.SystemUpTime*1000;startRecord=[long]$start.RecordId;bootRecord=[long]$boot.RecordId;bootType=[Convert]::ToInt32(($t -replace '^0x',''),16);clockChanges=$changes.Count;logComplete=($first.RecordId -le ${previousStartRecord??'$start.RecordId'});priorStartRecord=${previousStartRecord===null?'0':'[long]$old.RecordId'};priorStartMs=${previousStartRecord===null?'0':"(millis $oldTime[0].'#text')"}}|ConvertTo-Json -Compress
} catch {exit 1}`;
  const result=await runner({executable:'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    args:['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],signal,timeoutMs:5000,isolateConsole:false});
  signal.throwIfAborted();
  if(result.code!==0||result.error||result.termination!=='none'||result.processState!=='exited'||!result.safeToReleaseLock||!result.drainComplete||result.stderr.trim()||Buffer.byteLength(result.stdout)>2048)throw Error('Boot inspection unavailable');
  const value=strictJson(Buffer.from(result.stdout));
  if(!value||typeof value!=='object'||Object.keys(value).sort().join()!==['bootMs','observedMs','uptimeMs','startRecord','bootRecord','bootType','clockChanges','logComplete','priorStartRecord','priorStartMs'].sort().join())throw Error('Unknown boot schema');
  const b=value as BootObservation;validateBoot(b);return b;
}
/** First observation has no previous-record lookup and is not a restart proof. */
export const windowsInitialBootProbe=(runner:ProcessRunner,signal:AbortSignal):Promise<BootObservation>=>windowsBootProbe(runner,null,signal);
