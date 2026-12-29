param([ValidateSet('Devices','Volume')][string]$Mode='Devices',[string]$Path)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
if($Mode -eq 'Volume'){
 if(-not [IO.Path]::IsPathRooted($Path) -or $Path.StartsWith('\\')){throw 'Local absolute staging path required.'}
 $drive=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($Path))
 [pscustomobject]@{driveType=$drive.DriveType.ToString()} | ConvertTo-Json -Compress
}else{
 $devices=@(Get-CimInstance Win32_CDROMDrive -OperationTimeoutSec 30 | ForEach-Object {
  [pscustomobject]@{pnpDeviceId=$_.PNPDeviceID;name=$_.Name;drive=$_.Drive;mediaLoaded=[bool]$_.MediaLoaded}
 })
 ConvertTo-Json -InputObject $devices -Compress
}
