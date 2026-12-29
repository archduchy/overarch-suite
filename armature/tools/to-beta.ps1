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
if ((Get-FileHash "$from\resources\app.asar").Hash -ne (Get-FileHash "$to\resources\app.asar").Hash) { throw "the copy differs" }
Write-Output "beta is now $new (was $old, kept in backups\beta-$old)"
