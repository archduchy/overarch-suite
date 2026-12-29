# A Studio of its own for the proof: -Start opens the throwaway place and keeps the process id, -Stop ends that one process and no other.
param([switch]$Start, [switch]$Stop, [string]$Place = "test-runs\roblox\armature-proof.rbxlx")
$root = Split-Path (Split-Path $PSScriptRoot); $note = Join-Path $root "test-runs\roblox\pid.txt"; $file = Join-Path $root $Place
if ($Stop -or $Start) {
	if (Test-Path $note) {
		$p = Get-Process -Id ([int](Get-Content $note)) -ErrorAction SilentlyContinue
		if ($p -and $p.ProcessName -eq "RobloxStudioBeta" -and $p.MainWindowTitle -like "*armature-proof*") { Stop-Process -Id $p.Id -Force; $p.WaitForExit(); "ended $($p.Id)" }
		Remove-Item $note
	}
}
if ($Start) {
	$free = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB
	if ($free -lt 4) { "only $([math]::Round($free, 1)) GB free: not started"; exit 1 }
	$exe = Get-ChildItem "$env:LOCALAPPDATA\Roblox\Versions\*\RobloxStudioBeta.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
	$p = Start-Process -FilePath $exe.FullName -ArgumentList "-task EditFile -localPlaceFile `"$file`"" -WindowStyle Minimized -PassThru
	Set-Content -Path $note -Value $p.Id
	for ($n = 0; $n -lt 90; $n++) { Start-Sleep 2; $p.Refresh(); if ($p.MainWindowTitle -like "*armature-proof*") { break } }
	"started $($p.Id): $($p.MainWindowTitle)"
}
