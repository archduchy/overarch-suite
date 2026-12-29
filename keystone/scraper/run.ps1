# One command: collect today's webnovel.com trends into data\<date>\ .
# Opens your Chrome (minimised), lets the extension fetch the pages, then exits.
# Usage:  .\run.ps1            (extra args go to scraper.py, e.g. .\run.ps1 run --pages 1)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$py = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path $py)) {
    Write-Host 'First run: creating .venv ...'
    py -3 -m venv .venv
    & $py -m pip install --quiet -r requirements.txt
}
$cmd = @($args)
if ($cmd.Count -eq 0) { $cmd = @('run') }
& $py scraper.py @cmd
exit $LASTEXITCODE
