// Emboss.exe: starts Emboss without a console window. Built by build.mjs with the C#
// compiler that is part of Windows. A second start brings the open window to the front.
//   Emboss.exe                       open the window
//   Emboss.exe "C:\...\a.fig" ...    open these files, in the open window if there is one
//   Emboss.exe --show                the same for Claude, which hears of a failure itself
//   Emboss.exe --background          have the editor run for Claude without a window
//   Emboss.exe --link "emboss:..."   what Windows runs for a clicked link; the link alone works too
//   Emboss.exe --link-stdin          how it starts itself again with the link, see PassOn()
//   Emboss.exe --hurry name [pid]    helps a browser that is closing to end, see Hurry()
//   Emboss.exe --browsers            prints the default browser and those on this PC, see Browsers()
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Emboss")]
[assembly: AssemblyProduct("Emboss")]

static class Launcher
{
    delegate bool EnumProc(IntPtr window, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassName(IntPtr window, StringBuilder name, int length);

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    struct PropertyKey { public Guid Set; public uint Id; }
    [StructLayout(LayoutKind.Sequential)]
    struct PropVariant { public ushort Type; public ushort R1, R2, R3; public IntPtr Value; public IntPtr More; }
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore
    {
        void GetCount(out uint count);
        void GetAt(uint index, out PropertyKey key);
        void GetValue(ref PropertyKey key, out PropVariant value);
        void SetValue(ref PropertyKey key, ref PropVariant value);
        void Commit();
    }
    [DllImport("shell32.dll", PreserveSig = false)]
    static extern void SHGetPropertyStoreForWindow(IntPtr window, ref Guid type, out IPropertyStore store);

    // Makes the window Emboss's own on the taskbar: its name, its icon, and what a pinned button
    // starts. Without this Windows takes it for one of the browser's windows.
    static void SetIdentity(IntPtr window)
    {
        try
        {
            Guid type = typeof(IPropertyStore).GUID;
            IPropertyStore store;
            SHGetPropertyStoreForWindow(window, ref type, out store);
            string program = Assembly.GetExecutingAssembly().Location;
            Set(store, 2, "\"" + program + "\"");
            Set(store, 4, "Emboss");
            Set(store, 3, (BuildInfo.Icon == "" ? program : BuildInfo.Icon) + ",0");
            // The id goes last: Windows reads the others when it changes.
            Set(store, 5, BuildInfo.AppId);
            Marshal.ReleaseComObject(store);
        }
        catch (Exception error) { Note("the taskbar button could not be named: " + error.Message); }
    }

    static void Set(IPropertyStore store, uint id, string text)
    {
        PropertyKey key = new PropertyKey();
        key.Set = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");  // System.AppUserModel
        key.Id = id;
        PropVariant value = new PropVariant();
        value.Type = 31;  // VT_LPWSTR
        value.Value = Marshal.StringToCoTaskMemUni(text);
        try { store.SetValue(ref key, ref value); }
        finally { Marshal.FreeCoTaskMem(value.Value); }
    }

    static readonly IntPtr MessageOnly = new IntPtr(-3);
    const uint OwnerWindow = 4;
    const int Restore = 9;

    static string ClassOf(IntPtr window)
    {
        StringBuilder name = new StringBuilder(300);
        GetClassName(window, name, name.Capacity);
        return name.ToString();
    }

    // A browser keeps one hidden window per profile, whose process owns that profile's visible
    // windows. Chromium titles it with the profile's folder, Firefox names its class after it.
    static uint FindBrowser(string profile)
    {
        uint browser = 0;
        IntPtr marker = FindWindowEx(MessageOnly, IntPtr.Zero, "Chrome_MessageWindow", profile);
        if (marker != IntPtr.Zero) GetWindowThreadProcessId(marker, out browser);
        if (browser != 0) return browser;
        EnumWindows(delegate(IntPtr window, IntPtr data)
        {
            string name = ClassOf(window);
            if (!name.StartsWith("Mozilla_", StringComparison.Ordinal)) return true;
            if (!name.EndsWith("_" + profile + "_RemoteWindow", StringComparison.OrdinalIgnoreCase)) return true;
            GetWindowThreadProcessId(window, out browser);
            return false;
        }, IntPtr.Zero);
        return browser;
    }

    static IntPtr FindAppWindow(string profile)
    {
        uint browser = FindBrowser(profile);
        if (browser == 0) return IntPtr.Zero;
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr window, IntPtr data)
        {
            uint pid;
            GetWindowThreadProcessId(window, out pid);
            if (pid != browser || !IsWindowVisible(window) || GetWindowTextLength(window) == 0) return true;
            if (GetWindow(window, OwnerWindow) != IntPtr.Zero) return true;
            string name = ClassOf(window);
            if (!name.StartsWith("Chrome_WidgetWin") && name != "MozillaWindowClass") return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    static void Focus(IntPtr window)
    {
        if (IsIconic(window)) ShowWindow(window, Restore);
        SetForegroundWindow(window);
    }

    // The one form a link may have; lib/link.mjs holds the same pattern. Everything that is not
    // exactly this ends in BadLink, however it was put together.
    static readonly Regex JoinLink = new Regex(
        "\\Aemboss://join/1/[A-Za-z0-9_-]{21}[AQgw]#[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]" +
        "\\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]\\z", RegexOptions.CultureInvariant);
    const string BadLink = "This is not a complete Emboss invitation, so nothing was opened. Ask for the " +
        "link again, or make sure you both have the same version of Emboss.";
    const int MaxLink = 1000;

    // Null when no link was given, "" when something was that is not one.
    static string ReadLink(string[] args)
    {
        string given = null;
        if (args.Length > 0 && args[0] == "--link") given = args.Length == 2 ? args[1] : "";
        else if (args.Length > 0 && args[0].StartsWith("emboss:", StringComparison.OrdinalIgnoreCase))
            given = args.Length == 1 ? args[0] : "";
        return given == null || JoinLink.IsMatch(given) ? given : "";
    }

    static string ReadLinkFromStdin()
    {
        byte[] bytes = new byte[MaxLink];
        int length = 0, read;
        using (Stream input = Console.OpenStandardInput())
            while (length < MaxLink && (read = input.Read(bytes, length, MaxLink - length)) > 0) length += read;
        // .NET puts a byte order mark first on a Windows set to UTF-8.
        string text = Encoding.UTF8.GetString(bytes, 0, length).TrimStart('\uFEFF');
        return JoinLink.IsMatch(text) ? text : "";
    }

    static void WriteLink(Process process, string link)
    {
        byte[] bytes = Encoding.ASCII.GetBytes(link);
        using (Stream input = process.StandardInput.BaseStream) input.Write(bytes, 0, bytes.Length);
    }

    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);

    // The files it was started with, as further arguments for lib/open.mjs, which says so when one
    // is not there; "" for none. A path cannot hold a quotation mark.
    static string FileArguments(string[] args)
    {
        StringBuilder files = new StringBuilder();
        foreach (string arg in args)
        {
            if (arg.Trim() == "" || arg.StartsWith("--")) return "";
            string path = arg.Replace("\"", "");
            try { path = Path.GetFullPath(path); }
            // Not a path; open.mjs says that there is no such file.
            catch (ArgumentException) { }
            catch (NotSupportedException) { }
            catch (PathTooLongException) { }
            files.Append(" --file \"").Append(path.TrimEnd('\\')).Append('"');
        }
        return files.ToString();
    }

    // Windows puts a clicked link on this program's command line, where other programs can read it,
    // and starting or showing a message can take minutes. So a second copy goes on with the link
    // from its input, and this one ends at once.
    static int PassOn(string link)
    {
        ProcessStartInfo start = new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, "--link-stdin");
        start.UseShellExecute = false;
        start.RedirectStandardInput = true;
        using (Process process = Process.Start(start))
        {
            AllowSetForegroundWindow(process.Id);
            WriteLink(process, link);
        }
        return 0;
    }

    static string NodePath(string programFolder)
    {
        // The copy for friends brings its own and never uses another.
        if (!Path.IsPathRooted(BuildInfo.Node))
        {
            string own = Path.Combine(programFolder, BuildInfo.Node);
            return File.Exists(own) ? own : null;
        }
        foreach (string folder in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            try
            {
                string path = Path.Combine(folder.Trim().Trim('"'), "node.exe");
                if (File.Exists(path)) return path;
            }
            catch (ArgumentException) { }
        }
        return File.Exists(BuildInfo.Node) ? BuildInfo.Node : null;
    }

    static int RunNode(string programFolder, string appFolder, string option, string link, bool forClaude, out string error)
    {
        string script = Path.Combine(appFolder, "lib", "open.mjs");
        string node = NodePath(programFolder);
        if (!File.Exists(script) || (node == null && !Path.IsPathRooted(BuildInfo.Node)))
        {
            error = "Some of Emboss's files are missing. If you opened it inside the zip file, " +
                "unzip the whole folder first, then open Emboss from there.";
            return 1;
        }
        if (node == null) { error = "Node.js was not found on this PC."; return 1; }
        ProcessStartInfo start = new ProcessStartInfo(node);
        start.Arguments = "\"" + script + "\"" + option + (link != null ? " --link-stdin" : "");
        start.WorkingDirectory = appFolder;
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.EnvironmentVariables["EMBOSS_DATA"] = DataFolder(appFolder);
        // Some things only the person decides, by opening Emboss (lib/carry-over.mjs). Said here, so
        // that it also holds for a connector from before an update that is still running.
        start.EnvironmentVariables["EMBOSS_ASKED_BY"] = forClaude ? "claude" : "person";
        start.RedirectStandardInput = link != null;
        // The message goes through a file: a pipe would stay open for as long as the server lives.
        using (Process process = Process.Start(start))
        {
            if (link != null)
            {
                try { WriteLink(process, link); }
                catch (IOException) { }  // It ended already; its exit code says why.
            }
            // An editor without a window may finish Claude's running calls first.
            if (!process.WaitForExit(150000)) { error = "Emboss took too long to start."; return 1; }
            error = process.ExitCode == 0 ? null : LastError(appFolder);
            return process.ExitCode;
        }
    }

    static string DataFolder(string appFolder)
    {
        string other = Environment.GetEnvironmentVariable("EMBOSS_DATA");
        if (!string.IsNullOrEmpty(other)) return Path.GetFullPath(other);
        if (BuildInfo.HomeFolder == "") return Path.Combine(appFolder, "data");
        // Node.js finds the home folder the same way (lib/config.mjs).
        string home = Environment.GetEnvironmentVariable("USERPROFILE");
        if (string.IsNullOrEmpty(home)) home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        return Path.Combine(home, BuildInfo.HomeFolder);
    }

    // One line in the log that the server writes as well.
    static void Note(string text)
    {
        string programFolder = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string logs = Path.Combine(DataFolder(Path.Combine(programFolder, BuildInfo.AppFolder).TrimEnd('\\')), "logs");
        string line = DateTime.UtcNow.ToString("o") + " Emboss.exe: " + text + "\n";
        try
        {
            Directory.CreateDirectory(logs);
            // A running server keeps this file open for writing.
            using (FileStream log = new FileStream(Path.Combine(logs, "server.log"), FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete))
            {
                byte[] bytes = new UTF8Encoding(false).GetBytes(line);
                log.Write(bytes, 0, bytes.Length);
            }
        }
        catch (IOException) { Console.Error.Write(line); }
        catch (UnauthorizedAccessException) { Console.Error.Write(line); }
    }

    const int NeedsWindow = 6;

    static string LastError(string appFolder)
    {
        try { return File.ReadAllText(Path.Combine(DataFolder(appFolder), "logs", "start-error.txt")); }
        catch (IOException) { return "Emboss could not start."; }
    }

    [DllImport("kernel32.dll")] static extern IntPtr OpenThread(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll")] static extern bool SetThreadPriority(IntPtr thread, int priority);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    const uint SetInformation = 0x20;
    const int Highest = 2;
    const int HurryFor = 15000;
    // A browser at work has dozens of threads.
    const int DyingThreads = 3;

    // Windows ends a program only after each of its threads has run once more. Chromium gives its
    // thread for chores the lowest priority, so that can take up to a minute, in which the
    // profile stays taken. This raises the threads of the browser with that name and id, or of every
    // one with that name that has only such threads left.
    static int Hurry(string name, string id)
    {
        int wanted = 0;
        if (id != null && !int.TryParse(id, out wanted)) return 1;
        for (int waited = 0; waited < HurryFor; waited += 200)
        {
            bool found = false;
            foreach (Process process in Process.GetProcesses())
            {
                try
                {
                    if (!process.ProcessName.Equals(name, StringComparison.OrdinalIgnoreCase)) continue;
                    if (id != null ? process.Id != wanted : process.Threads.Count > DyingThreads) continue;
                    found = true;
                    foreach (ProcessThread thread in process.Threads)
                    {
                        IntPtr handle = OpenThread(SetInformation, false, (uint)thread.Id);
                        if (handle == IntPtr.Zero) continue;
                        SetThreadPriority(handle, Highest);
                        CloseHandle(handle);
                    }
                }
                // It ended meanwhile, or belongs to another account.
                catch (InvalidOperationException) { }
                catch (System.ComponentModel.Win32Exception) { }
                finally { process.Dispose(); }
            }
            if (!found) return 0;
            Thread.Sleep(200);
        }
        return 0;
    }

    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
    static extern int AssocQueryString(uint flags, uint what, string about, string verb, StringBuilder text, ref uint length);
    const uint IsProtocol = 0x1000;
    const uint Executable = 2;

    // One line each, "default" or "installed", a tab, and the program's path. It only reads.
    static int Browsers()
    {
        StringBuilder lines = new StringBuilder();
        StringBuilder path = new StringBuilder(2048);
        uint length = (uint)path.Capacity;
        if (AssocQueryString(IsProtocol, Executable, "http", "open", path, ref length) == 0)
            lines.Append("default\t").Append(path).Append('\n');
        foreach (RegistryHive hive in new RegistryHive[] { RegistryHive.CurrentUser, RegistryHive.LocalMachine })
            foreach (RegistryView view in new RegistryView[] { RegistryView.Registry64, RegistryView.Registry32 })
                foreach (string program in Installed(hive, view))
                    lines.Append("installed\t").Append(program).Append('\n');
        byte[] bytes = new UTF8Encoding(false).GetBytes(lines.ToString());
        using (Stream output = Console.OpenStandardOutput()) output.Write(bytes, 0, bytes.Length);
        return 0;
    }

    static System.Collections.Generic.List<string> Installed(RegistryHive hive, RegistryView view)
    {
        System.Collections.Generic.List<string> found = new System.Collections.Generic.List<string>();
        try
        {
            using (RegistryKey root = RegistryKey.OpenBaseKey(hive, view))
            using (RegistryKey all = root.OpenSubKey("SOFTWARE\\Clients\\StartMenuInternet"))
            {
                if (all == null) return found;
                foreach (string name in all.GetSubKeyNames())
                    using (RegistryKey open = all.OpenSubKey(name + "\\shell\\open\\command"))
                    {
                        string command = open == null ? null : open.GetValue(null) as string;
                        Match program = Regex.Match(command ?? "", "^\\s*(?:\"([^\"]+)\"|(.+?\\.exe))", RegexOptions.IgnoreCase);
                        if (program.Success)
                            found.Add(program.Groups[1].Success ? program.Groups[1].Value : program.Groups[2].Value);
                    }
            }
        }
        catch (System.Security.SecurityException error) { Note("the list of browsers could not be read: " + error.Message); }
        catch (UnauthorizedAccessException error) { Note("the list of browsers could not be read: " + error.Message); }
        catch (IOException error) { Note("the list of browsers could not be read: " + error.Message); }
        return found;
    }

    // The folder of the browser Emboss runs in; lib/profiles.mjs writes that file.
    static string Profile(string dataFolder)
    {
        string name = FirstProfile;
        try
        {
            Match saved = Regex.Match(File.ReadAllText(Path.Combine(dataFolder, "browser.json")),
                "\"profile\"\\s*:\\s*\"([a-z0-9]+-profile(?:-[0-9]+)?)\"");
            if (saved.Success) name = saved.Groups[1].Value;
        }
        // The first start.
        catch (FileNotFoundException) { }
        catch (DirectoryNotFoundException) { }
        catch (IOException error) { Note("browser.json could not be read: " + error.Message); }
        catch (UnauthorizedAccessException error) { Note("browser.json could not be read: " + error.Message); }
        return Path.Combine(dataFolder, name);
    }
    const string FirstProfile = "edge-profile";

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--hurry")
            return args.Length < 2 || args.Length > 3 ? 1 : Hurry(args[1], args.Length == 3 ? args[2] : null);
        if (args.Length == 1 && args[0] == "--browsers") return Browsers();
        string link = ReadLink(args);
        if (link != null) return PassOn(link);
        if (args.Length == 1 && args[0] == "--link-stdin") link = ReadLinkFromStdin();
        if (link == "")
        {
            MessageBox.Show(BadLink, "Emboss", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
        // A connector from before an update still starts the editor this way.
        bool hidden = args.Length == 1 && args[0] == "--background";
        bool forClaude = hidden || (args.Length == 1 && args[0] == "--show");
        string programFolder = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string appFolder = Path.Combine(programFolder, BuildInfo.AppFolder).TrimEnd('\\');
        string data = DataFolder(appFolder);
        string profile = Profile(data);

        // One start at a time: a second double click waits, then finds the first one's window.
        // Named as in every version before, so that one from before an update waits too.
        string name = "Local\\Emboss-" + Path.Combine(data, FirstProfile).ToLowerInvariant().Replace('\\', '/');
        using (Mutex mutex = new Mutex(false, name))
        {
            try { if (!mutex.WaitOne(160000)) return 1; }
            catch (AbandonedMutexException) { }
            try
            {
                IntPtr window = FindAppWindow(profile);
                if (window != IntPtr.Zero && !hidden) Focus(window);
                string error;
                int code = 0;
                if (hidden)
                {
                    code = RunNode(programFolder, appFolder, " --hidden", link, forClaude, out error);
                    // A build from before 1.0.0 has no editor without a window (lib/open.mjs).
                    if (code != NeedsWindow) return code;
                }
                code = RunNode(programFolder, appFolder, (window == IntPtr.Zero ? " --window" : "") + FileArguments(args), link, forClaude, out error);
                if (code != 0)
                {
                    if (!forClaude)
                        MessageBox.Show(error, "Emboss", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return code;
                }
                // The server may just have moved to another browser.
                if (window == IntPtr.Zero) profile = Profile(data);
                for (int waited = 0; window == IntPtr.Zero && waited < 20000; waited += 100)
                {
                    Thread.Sleep(100);
                    window = FindAppWindow(profile);
                }
                if (window != IntPtr.Zero) SetIdentity(window);
                return window == IntPtr.Zero ? 2 : 0;
            }
            finally { mutex.ReleaseMutex(); }
        }
    }
}
