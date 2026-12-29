# Registers (or removes) the once-a-day Windows scheduled task.
#   .\install-task.ps1                 register, daily at 10:00
#   .\install-task.ps1 -At 07:30       register at another time
#   .\install-task.ps1 -Remove         delete the task
# Runs only while you are logged on (it needs your Chrome); starts, scrapes ~5 minutes, exits.
param([string]$At = '10:00', [switch]$Remove)
$name = 'WebnovelTrendScraper-Daily'
if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Host "Removed $name"
    return
}
$run = Join-Path $PSScriptRoot 'run.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$run`"" `
    -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 60) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
    -Description "Daily webnovel.com trend snapshot ($PSScriptRoot). Remove: install-task.ps1 -Remove" `
    -Force | Out-Null
Get-ScheduledTask -TaskName $name | Select-Object TaskName, State
