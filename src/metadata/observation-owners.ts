import type {ProcessRunner} from '../process.js';
/** Scoped cooperative-runtime absence + read-only sharing probe. No global process/OS-cache/durability assertion. */
export async function probeObservationOwners(runner:ProcessRunner,executable:string,scope:{node:string;scripts:string[];files:string[];selfPid:number},signal:AbortSignal){
  signal.throwIfAborted();
  if(!scope.scripts.length||scope.scripts.length>16||scope.files.length>256||!Number.isSafeInteger(scope.selfPid)||scope.selfPid<=0||[scope.node,...scope.scripts].some(s=>/[%'_\[\]\r\n]/.test(s)))throw Error('Unsupported owner query scope');
  const data=Buffer.from(JSON.stringify(scope)).toString('base64');
  const script=`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$handles=New-Object Collections.Generic.List[IO.FileStream]
try {
 $s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}'))|ConvertFrom-Json
 function wql($v){$v.Replace('\\','\\\\')}
 $parts=@($s.scripts|ForEach-Object {"CommandLine LIKE '%"+(wql $_)+"%'"})
 $filter="ExecutablePath='"+(wql $s.node)+"' AND ProcessId <> "+$s.selfPid+" AND ("+($parts -join ' OR ')+")"
 $related=@(Get-CimInstance Win32_Process -Filter $filter -Property ProcessId)
 if($related.Count -ne 0){throw 'related owner'}
 foreach($f in $s.files){$handles.Add([IO.File]::Open($f,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None))}
 [ordered]@{version=1;relatedAbsent=$true;targetSharingClean=$true;scopeComplete=$true}|ConvertTo-Json -Compress
}catch{exit 1}finally{foreach($h in $handles){$h.Dispose()}}`;
  const r=await runner({executable,args:['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],signal,timeoutMs:30000,isolateConsole:false});
  signal.throwIfAborted();if(r.code!==0||r.error||r.termination!=='none'||r.processState!=='exited'||!r.safeToReleaseLock||!r.drainComplete||r.stderr.trim()||Buffer.byteLength(r.stdout)>512)throw Error('Scoped owners/I/O unknown');
  const value=JSON.parse(r.stdout);if(JSON.stringify(value)!==JSON.stringify({version:1,relatedAbsent:true,targetSharingClean:true,scopeComplete:true}))throw Error('Scoped owners/I/O unproven');
  return {otherOwners:false,pendingWrites:0} as const;
}
