# Puts an "Emboss" icon on the Desktop and lets Windows open emboss: links (invitations to a
# board) with it. For this Windows account only. Run it once, in this folder:
#   powershell -ExecutionPolicy Bypass -File make-shortcut.ps1
# To stop opening links with it (the Desktop icon stays; delete it like any other):
#   powershell -ExecutionPolicy Bypass -File make-shortcut.ps1 -RemoveLinks
param([switch]$RemoveLinks)
$ErrorActionPreference = 'Stop'
$scheme = 'Software\Classes\emboss'
$user = [Microsoft.Win32.Registry]::CurrentUser

# In the copy for friends the program is one folder up.
$program = Join-Path $PSScriptRoot 'Emboss.exe'
if (-not (Test-Path -LiteralPath $program)) {
  $program = Join-Path (Split-Path -Parent $PSScriptRoot) 'Emboss.exe'
}
# The link comes after a word of its own, so nothing in it is taken for an option.
$command = '"' + $program + '" --link "%1"'

if ($RemoveLinks) {
  $key = $user.OpenSubKey("$scheme\shell\open\command")
  $now = if ($key) { $key.GetValue(''); $key.Close() }
  if (-not $now) { Write-Output 'Windows does not open Emboss links; nothing to remove.' }
  elseif ($now -ne $command) { Write-Output "Another copy of Emboss opens the links, so nothing was removed: $now" }
  else {
    $user.DeleteSubKeyTree($scheme)
    Write-Output 'Windows no longer opens Emboss links. Pasting a link in Emboss still works.'
  }
  return
}

if (-not (Test-Path -LiteralPath $program)) {
  throw 'Emboss.exe is missing. Unzip the whole folder again, or run "node build.mjs" where the code is.'
}
$link = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Emboss.lnk'
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
$shortcut.TargetPath = $program
$shortcut.WorkingDirectory = Split-Path -Parent $program
$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'config.json') -Raw | ConvertFrom-Json
$icon = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot $config.icon))
$shortcut.IconLocation = "$icon,0"
$shortcut.Description = 'Opens Emboss'
$shortcut.Save()
Write-Output "Made $link"

$key = $user.CreateSubKey($scheme)
$key.SetValue('', 'URL:Emboss invitation')
$key.SetValue('URL Protocol', '')
$key.Close()
$key = $user.CreateSubKey("$scheme\DefaultIcon")
$key.SetValue('', '"' + $icon + '",0')
$key.Close()
$key = $user.CreateSubKey("$scheme\shell\open\command")
$key.SetValue('', $command)
$key.Close()
Write-Output 'Windows now opens Emboss links with this copy.'
