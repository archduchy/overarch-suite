"""The PowerShell part of the sound files (outreach.py runs it): reads chapter text with a voice that Windows already
has and saves it. No package, no network, nothing is played.

The child gets one argument, the folder of its job. job.json in it: {"mode": "voices"} or {"mode": "speak", "voice", "engine",
"rate", "m4a", "items": [{"id", "parts": [text or null for a pause]}]}. It prints one JSON line per step and writes
<id>.wav or <id>.m4a into that folder; outreach.py moves a file to the user's folder only when it is whole.
"""

SCRIPT = r"""param([string]$Dir)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
function Say($o) { [Console]::Out.WriteLine((ConvertTo-Json $o -Compress -Depth 5)); [Console]::Out.Flush() }
$winrt = $false; $asOp = $null; $asAct = $null
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
  [void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  [void][Windows.Media.Transcoding.MediaTranscoder, Windows.Media.Transcoding, ContentType = WindowsRuntime]
  [void][Windows.Media.MediaProperties.MediaEncodingProfile, Windows.Media.MediaProperties, ContentType = WindowsRuntime]
  $all = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
  $asOp = $all | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
  $asAct = $all | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncActionWithProgress`1' } | Select-Object -First 1
  $winrt = $true
} catch { }
function Wait-Op($op, $type) { $t = $asOp.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }
function Write-Head($fs, $rate, $ch, $bits, $len) {
  $b = New-Object IO.BinaryWriter($fs); $fs.Position = 0; $e = [Text.Encoding]::ASCII
  $b.Write($e.GetBytes('RIFF')); $b.Write([uint32](36 + $len)); $b.Write($e.GetBytes('WAVEfmt ')); $b.Write([uint32]16); $b.Write([uint16]1); $b.Write([uint16]$ch)
  $b.Write([uint32]$rate); $b.Write([uint32]($rate * $ch * $bits / 8)); $b.Write([uint16]($ch * $bits / 8)); $b.Write([uint16]$bits); $b.Write($e.GetBytes('data')); $b.Write([uint32]$len); $b.Flush()
}
function Read-Wav([byte[]]$b) {
  $p = 12; $f = $null
  while ($p + 8 -le $b.Length) {
    $id = [Text.Encoding]::ASCII.GetString($b, $p, 4); $n = [int64][BitConverter]::ToUInt32($b, $p + 4); $at = $p + 8
    if ($id -eq 'fmt ') { $f = @([BitConverter]::ToUInt16($b, $at + 2), [int][BitConverter]::ToUInt32($b, $at + 4), [BitConverter]::ToUInt16($b, $at + 14)) }
    if ($id -eq 'data') { $n = [Math]::Min($n, $b.Length - $at); return @{ ch = $f[0]; rate = $f[1]; bits = $f[2]; at = $at; len = [int]$n } }
    $p = $at + $n + ($n % 2)
  }
  throw 'the voice gave no sound'
}
function Convert-M4a($wav, $m4a) {
  $dir = Wait-Op ([Windows.Storage.StorageFolder, Windows.Storage, ContentType = WindowsRuntime]::GetFolderFromPathAsync((Split-Path $m4a))) ([Windows.Storage.StorageFolder])
  $src = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($wav)) ([Windows.Storage.StorageFile])
  $dst = Wait-Op ($dir.CreateFileAsync((Split-Path $m4a -Leaf), [Windows.Storage.CreationCollisionOption, Windows.Storage, ContentType = WindowsRuntime]::ReplaceExisting)) ([Windows.Storage.StorageFile])
  $prof = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateM4a([Windows.Media.MediaProperties.AudioEncodingQuality, Windows.Media.MediaProperties, ContentType = WindowsRuntime]::Low)
  $tc = New-Object Windows.Media.Transcoding.MediaTranscoder
  $pre = Wait-Op ($tc.PrepareFileTranscodeAsync($src, $dst, $prof)) ([Windows.Media.Transcoding.PrepareTranscodeResult, Windows.Media.Transcoding, ContentType = WindowsRuntime])
  if (-not $pre.CanTranscode) { throw ('Windows cannot make this M4A file: ' + $pre.FailureReason) }
  $asAct.MakeGenericMethod([double]).Invoke($null, @($pre.TranscodeAsync())).Wait()
}
$job = [IO.File]::ReadAllText((Join-Path $Dir 'job.json'), [Text.Encoding]::UTF8) | ConvertFrom-Json
if ($job.mode -eq 'voices') {
  $list = @()
  if ($winrt) { try { foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) { $list += @{ engine = 'winrt'; id = $v.Id; name = $v.DisplayName; lang = $v.Language } } } catch { } }
  if (-not $list.Count) { try { Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    foreach ($v in $s.GetInstalledVoices()) { if ($v.Enabled) { $list += @{ engine = 'sapi'; id = $v.VoiceInfo.Name; name = $v.VoiceInfo.Name; lang = $v.VoiceInfo.Culture.Name } } }; $s.Dispose() } catch { } }
  $m4a = $false
  if ($winrt -and $list.Count) { try { $w = Join-Path $Dir 'try.wav'; $fs = [IO.File]::Create($w); Write-Head $fs 16000 1 16 32000; $fs.Write((New-Object byte[] 32000), 0, 32000); $fs.Close()
    Convert-M4a $w (Join-Path $Dir 'try.m4a'); $m4a = (Get-Item (Join-Path $Dir 'try.m4a')).Length -gt 0 } catch { } }
  Say @{ t = 'voices'; voices = $list; m4a = $m4a }; exit 0
}
$syn = $null; $sapi = $null
if ($job.engine -eq 'winrt') {
  $syn = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
  $v = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Id -eq $job.voice } | Select-Object -First 1
  if (-not $v) { throw 'that voice is not installed any more' }
  $syn.Voice = $v; try { $syn.Options.SpeakingRate = [double]$job.rate } catch { }
} else { Add-Type -AssemblyName System.Speech; $sapi = New-Object System.Speech.Synthesis.SpeechSynthesizer; $sapi.SelectVoice($job.voice); $sapi.Rate = [int](([double]$job.rate - 1) * 10) }
foreach ($it in $job.items) {
  $wav = Join-Path $Dir ($it.id + '.wav'); $fs = [IO.File]::Create($wav); $fs.Write((New-Object byte[] 44), 0, 44); $fmt = $null; $i = 0; $n = @($it.parts).Count
  foreach ($part in $it.parts) {
    if ($null -eq $part) { if ($fmt) { $z = [int]($fmt.rate * $fmt.ch * $fmt.bits / 8); $fs.Write((New-Object byte[] $z), 0, $z) } }
    else {
      if ($syn) {
        $st = Wait-Op ($syn.SynthesizeTextToStreamAsync([string]$part)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime])
        $r = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($st); $ms = New-Object IO.MemoryStream; $r.CopyTo($ms); $b = $ms.ToArray(); $r.Dispose(); $st.Dispose()
      } else { $ms = New-Object IO.MemoryStream; $sapi.SetOutputToWaveStream($ms); $sapi.Speak([string]$part); $sapi.SetOutputToNull(); $b = $ms.ToArray() }
      $h = Read-Wav $b; if (-not $fmt) { $fmt = $h }
      if ($h.rate -ne $fmt.rate -or $h.ch -ne $fmt.ch -or $h.bits -ne $fmt.bits) { throw 'the voice changed its sound format' }
      $fs.Write($b, $h.at, $h.len)
    }
    $i++; Say @{ t = 'part'; id = $it.id; done = $i; of = $n }
  }
  if (-not $fmt) { $fs.Close(); throw 'there is nothing to read in this chapter' }
  $len = $fs.Length - 44; Write-Head $fs $fmt.rate $fmt.ch $fmt.bits $len; $fs.Close()
  $secs = [math]::Round($len / ($fmt.rate * $fmt.ch * $fmt.bits / 8), 1); $ext = 'wav'
  if ($job.m4a) { Convert-M4a $wav (Join-Path $Dir ($it.id + '.m4a')); Remove-Item $wav; $ext = 'm4a' }
  Say @{ t = 'file'; id = $it.id; ext = $ext; seconds = $secs }
}
Say @{ t = 'end' }
"""
