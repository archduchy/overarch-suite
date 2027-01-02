; A stand-in for the real installer, for the tests only. It installs nothing: it takes a mutex, writes down how it was started,
; waits until it is told to end, and ends with the number it is told. {#Place} is a temporary folder of the test run.
[Setup]
AppName=Pretend installer of a test
AppVersion=1.0
CreateAppDir=no
Uninstallable=no
PrivilegesRequired=lowest
Compression=none
OutputDir={#Place}
OutputBaseFilename=pretend

[Code]
procedure ExitProcess(Code: Cardinal);
  external 'ExitProcess@kernel32.dll stdcall';
function GetCurrentProcessId: Cardinal;
  external 'GetCurrentProcessId@kernel32.dll stdcall';

function InitializeSetup: Boolean;
var
  Lines: TArrayOfString;
  Text: AnsiString;
  EndFile: String;
  N: Integer;
begin
  if LoadStringFromFile('{#Place}\mutex.txt', Text) then
    CreateMutex(String(Text));
  SetArrayLength(Lines, 5);
  Lines[0] := IntToStr(GetCurrentProcessId);
  Lines[1] := ExpandConstant('{srcexe}');
  Lines[2] := GetCurrentDir;
  Lines[3] := GetEnv('PRETEND_MARK');
  Lines[4] := GetCmdTail;
  SaveStringsToUTF8File('{#Place}\started.new', Lines, False);
  N := 1000;
  while FileExists('{#Place}\started' + IntToStr(N) + '.txt') do
    N := N + 1;
  RenameFile('{#Place}\started.new', '{#Place}\started' + IntToStr(N) + '.txt');
  EndFile := '{#Place}\end' + IntToStr(N) + '.txt';
  N := 0;
  while (N < 900) and not LoadStringFromFile(EndFile, Text) do begin
    Sleep(50);
    N := N + 1;
  end;
  ExitProcess(StrToIntDef(String(Text), 99));
  Result := False;
end;
