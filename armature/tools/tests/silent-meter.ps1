# What Windows itself measures for the programs named by process id (-Of 1,2): one line of JSON with the sound sessions found and the loudest sample over -Ms. Reads only: no volume and no device is changed.
param([string]$Of, [int]$Ms = 1500)
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Devices {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDevices { [PreserveSig] int EnumAudioEndpoints(int flow, int state, out ICollection all); }
[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICollection { [PreserveSig] int GetCount(out int n); [PreserveSig] int Item(int i, out IDevice d); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDevice { [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IManager { [PreserveSig] int A(IntPtr a, int b, out IntPtr c); [PreserveSig] int B(IntPtr a, int b, out IntPtr c); [PreserveSig] int GetSessionEnumerator(out ISessions s); }
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISessions { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, [MarshalAs(UnmanagedType.IUnknown)] out object s); }
[Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISession { void a(); void b(); void c(); void d(); void e(); void f(); void g(); void h(); void i(); void j(); void k(); [PreserveSig] int GetProcessId(out int pid); }
[Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMeter { [PreserveSig] int GetPeakValue(out float v); }
public static class Meter {
  public static string Read(int[] of, int ms) {
    var want = new HashSet<int>(of); float top = 0; int most = 0, ends = 0, all = 0; var end = DateTime.UtcNow.AddMilliseconds(ms);
    while (DateTime.UtcNow < end) {
      ICollection c; int hr = ((IDevices)new Devices()).EnumAudioEndpoints(0, 1, out c); if (hr != 0) throw new Exception("devices " + hr); c.GetCount(out ends); int here = 0; all = 0;
      for (int i = 0; i < ends; i++) { IDevice d; c.Item(i, out d); var g = typeof(IManager).GUID; object o; if (d.Activate(ref g, 23, IntPtr.Zero, out o) != 0) continue; ISessions s; if (((IManager)o).GetSessionEnumerator(out s) != 0) continue; int n; s.GetCount(out n); all += n;
        for (int k = 0; k < n; k++) { object x; if (s.GetSession(k, out x) != 0) continue; int pid; ((ISession)x).GetProcessId(out pid); if (!want.Contains(pid)) continue; here++; float v; if (((IMeter)x).GetPeakValue(out v) == 0 && v > top) top = v; } }
      if (here > most) most = here; Thread.Sleep(15);
    }
    return "{\"devices\":" + ends + ",\"sessions\":" + all + ",\"mine\":" + most + ",\"peak\":" + top.ToString("R", System.Globalization.CultureInfo.InvariantCulture) + "}";
  }
}
'@
[Meter]::Read([int[]]($Of -split ','), $Ms)
