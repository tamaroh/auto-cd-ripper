import {lstat,readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {runProcess,type ProcessRunner} from '../process.js';
import {directory,plain,writeNew} from './private-store.js';

export interface RootEvidence {
  version:1; windows:true; fixedNtfs:true; ownerCurrent:true; privateDacl:true;
  userFullInheritance:true; ancestorsPlain:true;
}
export type RootProbe=(root:string,signal:AbortSignal)=>Promise<unknown>;
const fields=['version','windows','fixedNtfs','ownerCurrent','privateDacl','userFullInheritance','ancestorsPlain'];
function observation(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Root inspection unavailable');
  const r=value as Record<string,unknown>;
  if(Object.keys(r).sort().join()!==[...fields].sort().join()||r.version!==1||fields.slice(1).some(k=>typeof r[k]!=='boolean'))
    throw new Error('Root inspection unavailable');
  return r;
}
export function rootEvidence(value:unknown):RootEvidence {
  const r=observation(value);
  if(fields.slice(1).some(k=>r[k]!==true))
    throw new Error('Dedicated root privacy/locality not proven');
  return r as unknown as RootEvidence;
}

/** Read-only: returns booleans only, never owner names, SIDs, ACL text or path. */
function windowsPathProbe(runner:ProcessRunner,fileMode:boolean):RootProbe {
  return async(root,signal)=>{
    if(process.platform!=='win32')throw new Error('Windows root inspection required');
    await plain(root);
    const literal=root.replace(/'/g,"''");
    const script=`$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
try {
  $target='${literal}'
  $fileMode=${fileMode?'$true':'$false'}
  $stage='identity'
  $identity=[Security.Principal.WindowsIdentity]::GetCurrent().User
  $stage='acl'
  $security=if($fileMode){[IO.File]::GetAccessControl($target)}else{[IO.Directory]::GetAccessControl($target)}
  $stage='owner'
  $owner=$security.GetOwner([Security.Principal.SecurityIdentifier])
  $stage='descriptor'
  $raw=New-Object Security.AccessControl.RawSecurityDescriptor($security.GetSecurityDescriptorBinaryForm(),0)
  $private=$null -ne $raw.DiscretionaryAcl -and $raw.DiscretionaryAcl.Count -gt 0
  $inherits=$false
  $stage='rules'
  foreach($ace in $raw.DiscretionaryAcl) {
    if($ace -isnot [Security.AccessControl.CommonAce] -or $ace.IsCallback -or $ace.AceQualifier -ne [Security.AccessControl.AceQualifier]::AccessAllowed) {$private=$false;continue}
    $rootAclSid=$ace.SecurityIdentifier.Value
    if($rootAclSid -ne $identity.Value -and $rootAclSid -ne 'S-1-5-18' -and $rootAclSid -ne 'S-1-5-32-544') {$private=$false}
    if($rootAclSid -eq $identity.Value -and ($ace.AccessMask -band 2032127) -eq 2032127 -and (($fileMode -and ([int]$ace.AceFlags -band 8) -eq 0) -or (-not $fileMode -and ([int]$ace.AceFlags -band 3) -eq 3 -and ([int]$ace.AceFlags -band 12) -eq 0))) {$inherits=$true}
  }
  $plain=$true
  $stage='ancestors'
  $cursor=if($fileMode){New-Object IO.FileInfo($target)}else{New-Object IO.DirectoryInfo($target)}
  if(-not $cursor.Exists) {$plain=$false}
  while($null -ne $cursor) {if(($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {$plain=$false};$cursor=if($cursor -is [IO.FileInfo]){$cursor.Directory}else{$cursor.Parent}}
  $stage='drive'
  $drive=New-Object IO.DriveInfo([IO.Path]::GetPathRoot($target))
  [ordered]@{version=1;windows=$true;fixedNtfs=($drive.DriveType -eq [IO.DriveType]::Fixed -and $drive.DriveFormat -eq 'NTFS');ownerCurrent=($owner.Value -eq $identity.Value);privateDacl=[bool]$private;userFullInheritance=[bool]$inherits;ancestorsPlain=[bool]$plain}|ConvertTo-Json -Compress
} catch {[ordered]@{version=1;inspectionFailed=$true;stage=$stage;category=$_.CategoryInfo.Category.ToString();kind=$_.FullyQualifiedErrorId.Split(',')[0]}|ConvertTo-Json -Compress;exit 1}`;
    const executable=path.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    // Same bounded read-only console policy as windows.ts: legacy PowerShell drops redirected output when detached.
    const result=await runner({executable,args:['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],signal,timeoutMs:5000,isolateConsole:false});
    if(result.code===1&&result.stdout.length<=512){
      let stage='unknown',category='unknown',kind='unknown';try{
        const failure=JSON.parse(result.stdout);
        if(failure.inspectionFailed===true&&['identity','acl','owner','descriptor','rules','ancestors','drive'].includes(failure.stage))stage=failure.stage;
        if(['PermissionDenied','SecurityError','InvalidOperation','ObjectNotFound','NotSpecified','InvalidArgument','InvalidType','WriteError'].includes(failure.category))category=failure.category;
        if(['VariableNotWritable','TypeNotFound','InvalidOperation','MethodNotFound','MethodInvocationException','InvalidCastException','ParameterBindingException','OperatorNotSpecified','NamedParameterNotFound'].includes(failure.kind))kind=failure.kind;
      }catch{/* Never echo raw output. */}
      throw new Error('Root inspection unavailable: '+stage+' ('+category+'/'+kind+')');
    }
    if(result.code!==0||result.termination!=='none'||!result.safeToReleaseLock||!result.drainComplete||result.error||result.processState!=='exited'||result.stderr.trim()||result.stdout.length>512)
      throw new Error('Root inspection unavailable');
    try{return observation(JSON.parse(result.stdout.replace(/^\uFEFF/,'')));}catch{throw new Error('Root inspection unavailable');}
  };
}
export function windowsRootProbe(runner:ProcessRunner=runProcess):RootProbe{return windowsPathProbe(runner,false);}
/** For a file, userFullInheritance means inherited/applicable current-user FullControl, not propagating flags. */
export function windowsFileProbe(runner:ProcessRunner=runProcess):RootProbe{return windowsPathProbe(runner,true);}

/** Root is an application/reviewer configuration, never selected by CLI/environment. */
export class DedicatedRoot {
  constructor(readonly root:string,private readonly probe:RootProbe) {
    if(!path.isAbsolute(root)||path.resolve(root)!==root)throw new Error('Canonical dedicated root required');
  }
  async verify(selected:string,signal:AbortSignal):Promise<RootEvidence>{
    signal.throwIfAborted();
    if(path.resolve(selected).toLowerCase()!==this.root.toLowerCase())throw new Error('Different dedicated root refused');
    await directory(this.root);
    const evidence=rootEvidence(await this.probe(this.root,signal));signal.throwIfAborted();
    const stat=await lstat(await plain(this.root)),marker=path.join(this.root,'metadata-root.json');
    const identity={version:1,device:String(stat.dev),inode:String(stat.ino)};
    try{
      const safe=await plain(marker),info=await lstat(safe);
      if(info.size>256||JSON.stringify(JSON.parse(await readFile(safe,'utf8')))!==JSON.stringify(identity))throw new Error('Dedicated root identity changed');
    }catch(e){
      if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;
      if((await readdir(this.root)).length!==0)throw new Error('Uninitialized nonempty root refused');
      await writeNew(marker,identity);
    }
    signal.throwIfAborted();return evidence;
  }
}
