# Puts the finished build (Armature\) into beta\, which Overarch starts. The version that was there goes to backups\.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..").Path; $from = "$root\Armature"; $to = "$root\beta"
$open = Get-CimInstance Win32_Process -Filter "Name='Armature.exe'" | Where-Object { $_.ExecutablePath -like "$to\*" }
if ($open) { Write-Output "Armature is open from beta; close it first. Nothing was changed."; exit 1 }
$old = (Get-Content "$to\version.json" -Raw | ConvertFrom-Json).version; $new = (Get-Content "$from\version.json" -Raw | ConvertFrom-Json).version
$keep = "$root\backups\beta-$old"
if (-not (Test-Path $keep)) { New-Item -ItemType Directory -Force "$keep\resources" | Out-Null; Copy-Item "$to\Armature.exe", "$to\version.json" $keep; Copy-Item "$to\resources\app.asar" "$keep\resources" }
Copy-Item "$from\Armature.exe", "$from\READ ME FIRST.txt" $to -Force; Copy-Item "$from\resources\app.asar" "$to\resources" -Force
Copy-Item "$from\version.json" $to -Force
# .NET, not Get-FileHash: that one is missing when PowerShell 7's modules come first in PSModulePath
function Get-Sum($file) { $s = [IO.File]::OpenRead($file); $h = [Security.Cryptography.SHA256]::Create(); try { [BitConverter]::ToString($h.ComputeHash($s)) } finally { $s.Dispose(); $h.Dispose() } }
foreach ($f in 'Armature.exe', 'resources\app.asar', 'version.json', 'READ ME FIRST.txt') { if ((Get-Sum "$from\$f") -ne (Get-Sum "$to\$f")) { throw "the copy differs: $f" } }
Write-Output "beta is now $new (was $old, kept in backups\beta-$old)"
