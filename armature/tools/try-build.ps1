# Starts "Armature\Armature.exe" on a desktop of its own (nothing shows on screen), with a throwaway profile and
# animations folder, then runs tools\try-build.cjs against it and closes it. File > Import 3D Model... opens Windows' own
# dialog on that hidden desktop; a helper here types the test model's name into it. The program is started through a second
# name of the same file (a hard link), because Windows remembers the last folder of a dialog per program name.
param([string]$Exe = "$PSScriptRoot\..\Armature\Armature.exe", [int]$Port = 9333)
if ($env:ARMATURE_SILENT -ne '1') { Write-Output 'Not started, it could be heard: bash tools/look/finished.sh try-build'; exit 2 }
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class HiddenDesk {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r; public string desk; public string title; public int x, y, w, h, cw, ch, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr p, t; public int pid, tid; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktopW(string n, IntPtr d, IntPtr m, int f, uint a, IntPtr s);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string a, string c, IntPtr x, IntPtr y, bool i, uint f, IntPtr e, string d, ref SI s, out PI p);
  delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr d);
  [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr d, Each f, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr w, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr OpenDesktopW(string n, int f, bool i, uint a);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr w, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr p, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr w, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr w, uint m, IntPtr a, string b, uint f, uint ms, out IntPtr r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr w, uint m, IntPtr a, IntPtr b, uint f, uint ms, out IntPtr r);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);
  delegate bool Child(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, Child f, IntPtr l);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr w);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr w);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")] static extern IntPtr ReadText(IntPtr w, uint m, IntPtr a, System.Text.StringBuilder b, uint f, uint ms, out IntPtr r);
  // The box for the name in a save dialog (it sits deep inside) or in the one that picks a folder.
  static IntPtr NameBox(IntPtr dlg) {
    IntPtr folder = GetDlgItem(dlg, 0x480); if (folder != IntPtr.Zero) return folder; IntPtr found = IntPtr.Zero;
    EnumChildWindows(dlg, (w, l) => { var s = new System.Text.StringBuilder(64); GetClassNameW(w, s, 64); if (s.ToString() == "Edit" && GetDlgCtrlID(w) == 1001 && IsWindowVisible(w)) { found = w; return false; } return true; }, IntPtr.Zero);
    return found; }
  static volatile string all = ""; public static string Seen { get { return all; } } public static volatile string Picked = "no dialog came";
  // Waits for a file dialog on the hidden desktop (only this program is there; the dialog has a process of its own), types the file's path into it and presses Open. Then the same for the next file.
  public static void PickInDialog(string[] files, int seconds) {
    int at = 0; string log = "";
    var t = new System.Threading.Thread(() => {
      if (!SetThreadDesktop(desk)) { Picked = "no way onto the hidden desktop"; return; }
      var end = DateTime.Now.AddSeconds(seconds); string file = files[0]; var waited = DateTime.Now;
      var shown = OpenDesktopW("Default", 0, false, 0x0041); // to read which windows there are, and to post a close
      while (DateTime.Now < end) {
        if (shown != IntPtr.Zero) EnumDesktopWindows(shown, (w, l) => { int pid; GetWindowThreadProcessId(w, out pid); string n = ""; try { n = System.Diagnostics.Process.GetProcessById(pid).ProcessName; } catch { } if (n == "ArmatureTry" && IsWindowVisible(w)) { all += "!!! on the owner's desktop "; PostMessageW(w, 0x0010, IntPtr.Zero, IntPtr.Zero); } return true; }, IntPtr.Zero);
        IntPtr dlg = IntPtr.Zero;
        EnumDesktopWindows(desk, (w, l) => { var s = new System.Text.StringBuilder(64); GetClassNameW(w, s, 64); if (IsWindowVisible(w) && all.IndexOf(s + " ") < 0) all += s + " "; if (s.ToString() == "#32770" && IsWindowVisible(w)) { dlg = w; return false; } return true; }, IntPtr.Zero);
        if (dlg != IntPtr.Zero) {
          IntPtr a = GetDlgItem(dlg, 0x47C), b = a == IntPtr.Zero ? a : FindWindowExW(a, IntPtr.Zero, "ComboBox", null), edit = b == IntPtr.Zero ? NameBox(dlg) : FindWindowExW(b, IntPtr.Zero, "Edit", null), ok = GetDlgItem(dlg, 1), r;
          if (file == "say no") { // Windows' own question whether to replace a file: No, and then Cancel in the dialog behind it
            if (edit != IntPtr.Zero) { if (DateTime.Now > waited) { log += "no question about replacing came. "; } else { System.Threading.Thread.Sleep(200); continue; } } else { System.Threading.Thread.Sleep(500); IntPtr q = dlg, no = IntPtr.Zero; EnumChildWindows(q, (w, l) => { var s = new System.Text.StringBuilder(64); GetWindowTextW(w, s, 64); if (s.ToString() == "&No") { no = w; return false; } return true; }, IntPtr.Zero);
              for (int c = 0; c < 10 && IsWindow(q) && IsWindowVisible(q); c++) { PostMessageW(no, 0x00F5, IntPtr.Zero, IntPtr.Zero); System.Threading.Thread.Sleep(800); } // the button itself: this question ignores WM_COMMAND
              log += IsWindow(q) && IsWindowVisible(q) ? "the question about replacing did not go away. " : "said No to replacing. "; dlg = IntPtr.Zero; EnumDesktopWindows(desk, (w, l) => { var s = new System.Text.StringBuilder(64); GetClassNameW(w, s, 64); if (s.ToString() == "#32770" && IsWindowVisible(w)) { dlg = w; return false; } return true; }, IntPtr.Zero); }
            if (dlg != IntPtr.Zero) PostMessageW(dlg, 0x0111, (IntPtr)2, IntPtr.Zero); System.Threading.Thread.Sleep(800); Picked = log; System.IO.File.WriteAllText(System.IO.Path.Combine(System.IO.Path.GetDirectoryName(files[0]), "said-no.txt"), log); if (++at == files.Length) return; file = files[at]; continue; }
          if (edit != IntPtr.Zero && ok != IntPtr.Zero) { System.Threading.Thread.Sleep(700); SendMessageTimeoutW(edit, 0x000C, IntPtr.Zero, file, 2, 5000, out r); int eid = GetDlgCtrlID(edit); SendMessageTimeoutW(GetParent(edit), 0x0111, (IntPtr)((0x0300 << 16) | eid), edit, 2, 5000, out r); System.Threading.Thread.Sleep(300);
            // never press the button over a name that did not arrive: the file would go to a folder of the owner
            var got = new System.Text.StringBuilder(1024); ReadText(edit, 0x000D, (IntPtr)1024, got, 2, 5000, out r); if (got.ToString() != file) { Picked = log + "the name did not stay in the box: " + got; continue; } PostMessageW(dlg, 0x0111, (IntPtr)1, ok); var pressed = DateTime.Now; int again = 0; while (IsWindow(dlg) && IsWindowVisible(dlg) && DateTime.Now < end && !(at + 1 < files.Length && files[at + 1] == "say no")) { System.Threading.Thread.Sleep(50); // the dialog for a folder may take the first press for "go there": press its button again, as a person would
              if ((DateTime.Now - pressed).TotalSeconds > 4 * (again + 1)) { again++; PostMessageW(ok, 0x00F5, IntPtr.Zero, IntPtr.Zero); } } if (again > 0) log += "(pressed " + (again + 1) + " times) "; log += "picked " + System.IO.Path.GetFileName(file) + "; it took " + (DateTime.Now - pressed).TotalSeconds.ToString("0.0") + " s to close after Open was pressed. "; Picked = log; if (++at == files.Length) return; file = files[at]; waited = DateTime.Now.AddSeconds(20); continue; }
          Picked = log + "the dialog has no box for a name";
        }
        System.Threading.Thread.Sleep(200);
      } });
    t.IsBackground = true; t.Start(); }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr w, System.Text.StringBuilder s, int n);
  public static volatile string Icons = "no window with an icon came";
  // Asks the running window for the icons it hands to Windows (title bar: small, taskbar and Alt+Tab: big) and saves them as pictures.
  public static void SaveWindowIcons(string folder, int seconds) {
    var t = new System.Threading.Thread(() => {
      if (!SetThreadDesktop(desk)) { Icons = "no way onto the hidden desktop"; return; }
      var end = DateTime.Now.AddSeconds(seconds);
      while (DateTime.Now < end) {
        IntPtr main = IntPtr.Zero;
        EnumDesktopWindows(desk, (w, l) => { var s = new System.Text.StringBuilder(200); GetWindowTextW(w, s, 200); if (IsWindowVisible(w) && s.ToString().EndsWith("- Armature")) { main = w; return false; } return true; }, IntPtr.Zero);
        if (main != IntPtr.Zero) {
          IntPtr small, big; SendMessageTimeoutW(main, 0x7F, IntPtr.Zero, null, 2, 3000, out small); SendMessageTimeoutW(main, 0x7F, (IntPtr)1, null, 2, 3000, out big);
          if (small != IntPtr.Zero && big != IntPtr.Zero) { try { foreach (var x in new[] { new { n = "small", h = small }, new { n = "big", h = big } }) using (var i = System.Drawing.Icon.FromHandle(x.h)) using (var b = i.ToBitmap()) b.Save(folder + "\\window-icon-" + x.n + ".png", System.Drawing.Imaging.ImageFormat.Png); Icons = "saved"; } catch (Exception e) { Icons = e.Message; } return; }
        }
        System.Threading.Thread.Sleep(300);
      } });
    t.IsBackground = true; t.Start(); }
  static IntPtr desk;
  public static int Start(string name, string cmd, string dir) {
    desk = CreateDesktopW(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero); if (desk == IntPtr.Zero) throw new Exception("no desktop " + Marshal.GetLastWin32Error());
    var s = new SI(); s.cb = Marshal.SizeOf(s); s.desk = name; PI p;
    if (!CreateProcessW(null, cmd, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, dir, ref s, out p)) throw new Exception("not started " + Marshal.GetLastWin32Error());
    return p.pid; }
  public static void Done() { CloseDesktop(desk); }
}
'@
$root = (Resolve-Path "$PSScriptRoot\..").Path; $run = "$root\test-runs\built"
if (Test-Path $run) { Remove-Item -Recurse -Force $run }
New-Item -ItemType Directory -Force "$run\animations", "$run\profile", "$run\exports" | Out-Null
if (Test-Path "$root\test-runs\fixtures") { Copy-Item -Recurse "$root\test-runs\fixtures\*" "$run\animations" }
# exports start in the test folder, so that a slip of the helper can't land in the owner's Videos
[IO.File]::WriteAllText("$run\profile\export.json", (ConvertTo-Json -Compress @{ half = $null; folder = "$run\exports" }))
$env:R6ANIM_DIR = "$run\animations"; $env:R6ANIM_MCP_PORT = '0'
Get-ChildItem env: | Where-Object { $_.Name -like 'ELECTRON*' } | ForEach-Object { Remove-Item "env:$($_.Name)" }
$exePath = (Resolve-Path $Exe).Path; $link = Join-Path (Split-Path $exePath) 'ArmatureTry.exe'
$model = "$run\Built Robot.glb"; node -e "const m=require(process.argv[1]);require('fs').writeFileSync(process.argv[2],m.chain({n:4,len:1.2,side:.4}))" "$PSScriptRoot\tests\lib-models.cjs" $model
# the other two ways in: a .gltf with its data beside it, and an .obj with a colour file and a picture
node "$PSScriptRoot\tests\lib-side-files.cjs" "$run\side"; if ($LASTEXITCODE) { throw 'the test models were not made' }
node -e "const m=require(process.argv[1]);require('fs').writeFileSync(process.argv[2],m.png(40,20,(x,y)=>[255,0,0,255]))" "$PSScriptRoot\tests\lib-models.cjs" "$run\side\Built Sun.png"
node -e "const m=require(process.argv[1]),fs=require('fs');for(const i of [1,2,3])fs.writeFileSync(process.argv[2]+i+'.png',m.png(16,16,(x,y)=>x>=4*i&&x<4*i+4&&y>3&&y<12?[255,0,0,255]:[0,0,0,0]))" "$PSScriptRoot\tests\lib-models.cjs" "$run\side\Built Spin "
$moves = "$root\test-runs\blender\5.2\moves-62"; if (-not (Test-Path "$moves\made.json")) { throw 'run the test ways-in first: it makes the animated models' }
Copy-Item "$moves\walker.fbx" "$run\side\Built Walker.fbx"; Copy-Item "$moves\crane.blend" "$run\side\Built Truck.blend"; Copy-Item "$moves\walker.glb" "$run\side\Built Dancer.glb"
$models = [string[]]@($model, "$run\side\Built Crane.gltf", "$run\side\Built Crate.obj",
  # animated ones made by Blender: these two go through the Blender on this PC, the third asks which animation
  "$run\side\Built Walker.fbx", "$run\side\Built Truck.blend", "$run\side\Built Dancer.glb",
  # then File > Export...: one of each kind, and the first name again, answered with No
  "$run\exports\Built.mp4", "$run\exports\Built.webm", "$run\exports\Built Sheet.png", "$run\exports", "$run\exports\Built.mp4", "say no",
  # and a 2D project: a picture brought in, and a video of it
  "$run\side\Built Sun.png", "$run\exports\Built Flat.mp4",
  # pixel mode: a numbered series, and the folder for Easel
  "$run\side\Built Spin 1.png", "$run\exports",
  # an animation for Roblox Studio
  "$run\exports\Built Wave.rbxmx")
if (Test-Path $link) { Remove-Item -Force $link }
New-Item -ItemType HardLink -Path $link -Target $exePath | Out-Null
$id = [HiddenDesk]::Start("r6test$PID", "`"$link`" --mute-audio --user-data-dir=`"$run\profile`" --remote-debugging-port=$Port", (Split-Path $exePath))
New-Item -ItemType Directory -Force "$run\icons" | Out-Null
try { [HiddenDesk]::SaveWindowIcons("$run\icons", 90); [HiddenDesk]::PickInDialog($models, 860); node "$PSScriptRoot\try-build.cjs" $Port $run; $code = $LASTEXITCODE
  python "$PSScriptRoot\exe_icon.py" $exePath "$root\icon\armature-1.ico" "$run\icons"; if ($LASTEXITCODE) { $code = 1 }
  python "$PSScriptRoot\exe_icon.py" --window "$run\icons" "$root\icon\armature-1.ico"; if ($LASTEXITCODE) { $code = 1; Write-Output "     (the window's icons: $([HiddenDesk]::Icons))" }
  if ([HiddenDesk]::Picked -like '*said No to replacing*') { Write-Output "ok   Windows itself asked before replacing Built.mp4, and was told No" } else { Write-Output "FAIL Windows never asked before replacing Built.mp4"; $code = 1 }
  Write-Output "     (Windows' open dialog: $([HiddenDesk]::Picked); windows on the hidden desktop: $([HiddenDesk]::Seen))"
  $left = 40; while ($left -gt 0 -and (Get-Process -Id $id -ErrorAction SilentlyContinue)) { Start-Sleep -Milliseconds 500; $left-- }
  if ($left -gt 0) { Write-Output "ok   it closes by itself when its window is closed" } else { Write-Output "FAIL it was still running 20 seconds after its window was closed"; $code = 1 } }
finally { if (Get-Process -Id $id -ErrorAction SilentlyContinue) { taskkill /PID $id /T /F 2>$null | Out-Null }; [HiddenDesk]::Done(); Start-Sleep -Milliseconds 500; try { Remove-Item -Force $link -ErrorAction Stop } catch { Write-Output "left behind: $link" }; foreach ($n in 'Robot', 'Crane', 'Crate', 'Walker', 'Truck', 'Dancer', 'Sun', 'Spin') { Remove-Item -Force "$env:APPDATA\Microsoft\Windows\Recent\Built $n*.lnk" -ErrorAction SilentlyContinue } }
exit $code
