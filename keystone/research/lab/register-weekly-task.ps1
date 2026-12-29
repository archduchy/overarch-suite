# Registers the weekly task (Sundays 12:30, current user, runs only when logged on, exits after writing the brief).
# Remove it with:  Unregister-ScheduledTask -TaskName WebnovelLab-WeeklyBrief -Confirm:$false
$lab = Split-Path -Parent $MyInvocation.MyCommand.Path
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$lab\weekly-brief.ps1`"" -WorkingDirectory $lab
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 12:30
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "WebnovelLab-WeeklyBrief" -Action $action -Trigger $trigger -Settings $settings -Description "Writes research/lab/out/brief-<date>.md weekly" -Force
