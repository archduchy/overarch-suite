# A desktop of its own that nobody sees, served line by line to tools/look/window.cjs: starts the finished program there and asks Windows about its window.
# In: start <command line> | info | hit <x> <y> (from the window's left top) | place <x> <y> <w> <h> | sys <hex command> | msg <hex message> <hex w> <hex l> | also <command line> | alive2 | screens | alive | kill | quit. Out: one line of JSON each.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Threading; using System.Diagnostics;
public static class Desk {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r; public string desk; public string title; public int x, y, w, h, cw, ch, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr p, t; public int pid, tid; }
  [StructLayout(LayoutKind.Sequential)] public struct RC { public int l, t, r, b; }
  delegate bool Each(IntPtr w, IntPtr l); delegate bool Mon(IntPtr m, IntPtr dc, ref RC r, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktopW(string n, IntPtr d, IntPtr m, int f, uint a, IntPtr s);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr d);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string a, string c, IntPtr x, IntPtr y, bool i, uint f, IntPtr e, string d, ref SI s, out PI p);
  [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr d, Each f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w); [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w); [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr w);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w, out RC r); [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr w, int i); [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr w);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr w, IntPtr a, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr w, uint m, IntPtr a, IntPtr b, uint f, uint ms, out IntPtr r);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr c, Mon f, IntPtr l);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, int a, out RC r, int n);
  static IntPtr desk; static int pid, pid2; static string name;
  static IntPtr Win() { IntPtr f = IntPtr.Zero; EnumDesktopWindows(desk, (w, l) => { var s = new StringBuilder(300); GetWindowTextW(w, s, 300); if (IsWindowVisible(w) && s.ToString().EndsWith("- Armature")) { f = w; return false; } return true; }, IntPtr.Zero); return f; }
  static bool Runs(int p) { try { return p != 0 && !Process.GetProcessById(p).HasExited; } catch { return false; } }
  static bool Alive() { return Runs(pid); }
  static void Kill(int p) { if (Runs(p)) { var k = Process.Start(new ProcessStartInfo("taskkill", "/PID " + p + " /T /F") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true }); k.WaitForExit(); } }
  static int Windows() { int n = 0; EnumDesktopWindows(desk, (w, l) => { var s = new StringBuilder(300); GetWindowTextW(w, s, 300); if (IsWindowVisible(w) && s.ToString().EndsWith("- Armature")) n++; return true; }, IntPtr.Zero); return n; }
  static string R(RC r) { return "[" + r.l + "," + r.t + "," + (r.r - r.l) + "," + (r.b - r.t) + "]"; }
  static string Do(string line) {
    var a = line.Split(' '); IntPtr w = Win(), r; RC c;
    switch (a[0]) {
      case "also": // a second copy, beside the first
      case "start": var s = new SI(); s.cb = Marshal.SizeOf(s); s.desk = name; PI p; if (!CreateProcessW(null, line.Substring(a[0].Length + 1), IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref s, out p)) return "{\"error\":" + Marshal.GetLastWin32Error() + "}"; if (a[0] == "also") { pid2 = p.pid; return "{\"pid\":" + pid2 + "}"; } pid = p.pid; return "{\"pid\":" + pid + "}";
      case "alive": return Alive() ? "true" : "false";
      case "alive2": return Runs(pid2) ? "true" : "false";
      case "windows": return Windows().ToString();
      case "kill": Kill(pid); Kill(pid2); return "true";
      case "screens": var o = ""; EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr m, IntPtr dc, ref RC q, IntPtr l) => { o += (o == "" ? "" : ",") + R(q); return true; }, IntPtr.Zero); return "[" + o + "]";
    }
    if (w == IntPtr.Zero) return "null"; GetWindowRect(w, out c);
    switch (a[0]) {
      case "info": RC v; DwmGetWindowAttribute(w, 9, out v, 16); return "{\"rect\":" + R(c) + ",\"seen\":" + R(v) + ",\"min\":" + (IsIconic(w) ? "true" : "false") + ",\"max\":" + (IsZoomed(w) ? "true" : "false") + ",\"style\":" + (uint)GetWindowLongW(w, -16) + ",\"dpi\":" + GetDpiForWindow(w) + "}";
      case "hit": int x = c.l + int.Parse(a[1]), y = c.t + int.Parse(a[2]); SendMessageTimeoutW(w, 0x84, IntPtr.Zero, (IntPtr)((y << 16) | (x & 0xffff)), 2, 3000, out r); return r.ToInt64().ToString();
      case "place": SetWindowPos(w, IntPtr.Zero, int.Parse(a[1]), int.Parse(a[2]), int.Parse(a[3]), int.Parse(a[4]), 0x14); Thread.Sleep(300); GetWindowRect(w, out c); return R(c);
      case "sys": SendMessageTimeoutW(w, 0x112, (IntPtr)Convert.ToInt32(a[1], 16), IntPtr.Zero, 2, 3000, out r); return "true";
      case "msg": var ok = SendMessageTimeoutW(w, Convert.ToUInt32(a[1], 16), (IntPtr)Convert.ToInt64(a[2], 16), (IntPtr)Convert.ToInt64(a[3], 16), 2, 5000, out r); return ok == IntPtr.Zero ? "\"no answer\"" : r.ToInt64().ToString(); // to the test's own window only
    }
    return "null"; }
  public static void Serve(string n) {
    name = n; desk = CreateDesktopW(n, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero); if (desk == IntPtr.Zero) throw new Exception("no desktop " + Marshal.GetLastWin32Error());
    var t = new Thread(() => { if (!SetThreadDesktop(desk)) { Console.WriteLine("{\"error\":\"no way onto the desktop\"}"); return; } SetThreadDpiAwarenessContext((IntPtr)(-4)); Console.WriteLine("\"ready\""); string l; while ((l = Console.In.ReadLine()) != null && l != "quit") { try { Console.WriteLine(Do(l)); } catch (Exception e) { Console.WriteLine("{\"error\":\"" + e.GetType().Name + "\"}"); } } Do("kill"); });
    t.Start(); t.Join(); CloseDesktop(desk); }
}
'@
[Desk]::Serve("armature$PID")
