param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference='Stop'
$expected='EF45665AAE6C1C0EB4C0ECD8ECC6BED24F02F3CDDF6CFD72D8E5C9BC858BF110'
if((Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash -ne $expected){throw 'Not the Phase 1 recorded official portable ZIP.'}
# Deliberate bounded subset: no GUI, notifications/audio, external command encoders,
# translations, manual images, user settings or arbitrary files from the source tree.
$paths=@('freaccmd.exe','freac.dll','smooth.dll','iconv.dll','libgcc.dll','libstdc++.dll','CDRip.dll','eUpdate.dll','COPYING','Readme',
 'boca/boca.1.0.dll','boca/boca_decoder_cdrip.1.0.dll','boca/boca_deviceinfo_cdrip.1.0.dll',
 'boca/boca_encoder_flac.1.0.dll','boca/boca_tagger_flac.1.0.dll','boca/boca_tagger_vorbis.1.0.dll',
 'boca/boca_playlist_cuesheet.1.0.dll','boca/boca_playlist_m3u.1.0.dll','codecs/FLAC.dll','codecs/Ogg.dll','Ogg.dll')
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Archive).Path)
try{
 $files=@(foreach($relative in ($paths | Sort-Object)){
  # FLAC.dll imports Ogg.dll by basename. The root alias uses the SAME checked archive bytes.
  $archiveRelative=if($relative -eq 'Ogg.dll'){'codecs/Ogg.dll'}else{$relative}
  $entry=$zip.GetEntry('freac-1.1.7-x64/'+$archiveRelative)
  if($null -eq $entry){throw "Missing official archive entry: $relative"}
  $stream=$entry.Open();$sha=[Security.Cryptography.SHA256]::Create()
  try{$hash=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$sha.Dispose()}
  $record=[ordered]@{path=$relative;bytes=$entry.Length;sha256=$hash}
  if($archiveRelative -ne $relative){$record.sourcePath=$archiveRelative}
  $record
 })
 $manifest=[ordered]@{version=1;sourceUrl='https://github.com/enzo1982/freac/releases/download/v1.1.7/freac-1.1.7-windows-x64.zip';archiveSHA256=$expected.ToLowerInvariant();files=$files}
 $directory=Join-Path $PSScriptRoot '..\resources'
 $null=New-Item -ItemType Directory -Force -Path $directory
 $manifest|ConvertTo-Json -Depth 5|Set-Content -Encoding utf8 -LiteralPath (Join-Path $directory 'freac-1.1.7-x64-runtime.json')
 Write-Output "Manifest contains $($files.Count) known files; no archive content extracted."
}finally{$zip.Dispose()}
