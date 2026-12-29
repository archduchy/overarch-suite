# Writes out\brief-<date>.md and exits. Run by the WebnovelLab-WeeklyBrief scheduled task (Sundays 12:30).
$ErrorActionPreference = "Stop"
$lab = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = (Get-Command python -ErrorAction Stop).Source
$out = Join-Path $lab ("out\brief-" + (Get-Date -Format "yyyy-MM-dd") + ".md")
New-Item -ItemType Directory -Force (Join-Path $lab "out") | Out-Null
& $py -I (Join-Path $lab "lab.py") brief -o $out | Out-Null
if ($LASTEXITCODE -ne 0) { Add-Content (Join-Path $lab "out\weekly.log") "$(Get-Date -Format s) brief failed ($LASTEXITCODE)"; exit $LASTEXITCODE }
Add-Content (Join-Path $lab "out\weekly.log") "$(Get-Date -Format s) wrote $out"
