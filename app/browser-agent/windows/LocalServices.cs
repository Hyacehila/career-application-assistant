using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using MessageData = System.Collections.Generic.Dictionary<string, object>;

internal static class LocalServices {
    internal static readonly string Home = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA")
        ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CareerDesk");
    internal static readonly Encoding Utf8 = new UTF8Encoding(false);

    // Keep the existing per-user store and slot names so upgrading never rewrites a profile.
    internal static Dictionary<string,string> Profile(MessageData command) {
        var serializer = new JavaScriptSerializer { MaxJsonLength = 4000000 };
        string action = (string)command["action"];
        int slot = (int)command["slot"];
        if (slot < 0 || slot > 1) throw new InvalidDataException("资料版本无效。");
        if (action == "import") return MaterialImport.Read((string)command["file"]);
        if (action == "loadBrowserMode" || action == "saveBrowserMode") {
            string modeFile = Path.Combine(Home, "browser.bin");
            if (action == "loadBrowserMode") return ReadEncrypted(modeFile, serializer);
            var options = new Dictionary<string,string> {
                { "useExistingChrome", (bool)command["enabled"] ? "true" : "false" }
            };
            WriteEncrypted(modeFile, Utf8.GetBytes(serializer.Serialize(options)));
            return options;
        }
        if (action == "loadArchive" || action == "changeArchive") {
            string archive = Path.Combine(Home, "archive.bin");
            if (action == "loadArchive") return ReadEncrypted(archive, serializer);
            // Update just one record, even if another copy of CareerDesk is open.
            Directory.CreateDirectory(Home);
            using (var gate = new FileStream(archive + ".lock", FileMode.OpenOrCreate, FileAccess.Write, FileShare.None)) {
                var rows = ReadEncrypted(archive, serializer);
                string id = (string)command["id"], previous;
                rows.TryGetValue(id, out previous);
                if (previous != (string)command["previous"])
                    throw new InvalidDataException("该岗位已变更，请重新打开投递归档。");
                string next = (string)command["next"];
                if (next == null) rows.Remove(id);
                else rows[id] = next;
                WriteEncrypted(archive, Utf8.GetBytes(serializer.Serialize(rows)));
                return rows;
            }
        }

        bool models = action == "loadModels" || action == "saveModels";
        string file = Path.Combine(Home, models ? "models.bin" : "profile-" + slot + ".bin");
        if (action == "load" || action == "loadModels") return ReadEncrypted(file, serializer);
        if (action != "save" && action != "saveModels") throw new InvalidDataException("资料操作无效。");
        var values = serializer.ConvertToType<Dictionary<string,string>>(command["values"]);
        WriteEncrypted(file, Utf8.GetBytes(serializer.Serialize(values)));
        return values;
    }

    static Dictionary<string,string> ReadEncrypted(string file, JavaScriptSerializer serializer) {
        if (!File.Exists(file)) return new Dictionary<string,string>();
        var data = ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser);
        return serializer.Deserialize<Dictionary<string,string>>(Utf8.GetString(data));
    }

    static void WriteEncrypted(string dest, byte[] data) {
        var bytes = ProtectedData.Protect(data, null, DataProtectionScope.CurrentUser);
        Directory.CreateDirectory(Path.GetDirectoryName(dest));
        string tmp = dest + "." + Guid.NewGuid() + ".tmp";
        try {
            File.WriteAllBytes(tmp, bytes);
            if (File.Exists(dest)) File.Replace(tmp, dest, null);
            else File.Move(tmp, dest);
        } finally {
            if (File.Exists(tmp)) File.Delete(tmp);
        }
    }

    // Tests and the explicit command-line import use the same store as the host.
    internal static void ProfileRequest() {
        var serializer = new JavaScriptSerializer { MaxJsonLength = 8000000 };
        using (var output = new StreamWriter(Console.OpenStandardOutput(), Utf8)) {
            try {
                using (var input = new StreamReader(Console.OpenStandardInput(), Utf8)) {
                    var values = Profile(serializer.Deserialize<MessageData>(input.ReadToEnd()));
                    output.Write(serializer.Serialize(new { ok = true, values }));
                }
            } catch (Exception e) {
                output.Write(serializer.Serialize(new { ok = false, error = e is InvalidDataException ? e.Message : "无法读写本机资料。" }));
            }
        }
    }

    internal static string PickFile(IWin32Window owner, string kind) {
        string filter = kind == "photo" ? "证件照|*.jpg;*.jpeg;*.png;*.webp" : "附件文档|*.pdf;*.docx;*.doc";
        using (var dialog = new OpenFileDialog { Filter = filter, RestoreDirectory = true }) {
            return dialog.ShowDialog(owner) == DialogResult.OK ? dialog.FileName : null;
        }
    }

    internal static string Foreground(int pid, bool activate) {
        // Chrome can select a tab on a locked desktop without owning the foreground.
        const int UOI_IO = 6;
        int receivesInput;
        uint length;
        if (!GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()), UOI_IO,
            out receivesInput, sizeof(int), out length) || receivesInput == 0) return "unavailable";
        if (ChromeForeground(pid, activate)) return "foreground";
        return GetForegroundWindow() == IntPtr.Zero ? "unavailable" : "background";
    }

    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint threadId);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern bool GetUserObjectInformation(IntPtr desktop, int index, out int value, uint size, out uint needed);
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int processId);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle, out int processId);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr handle, StringBuilder name, int length);
    delegate bool WindowCallback(IntPtr handle, IntPtr arg);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr arg);

    // Called only after a user clicks a focus button. Never choose between
    // two windows by title or select a window owned by a different browser.
    static bool ChromeForeground(int pid, bool activate) {
        if(pid<=0)return false;
        try {
            using(var browser=Process.GetProcessById(pid)) {
                if(!String.Equals(browser.ProcessName,"chrome",StringComparison.OrdinalIgnoreCase))return false;
                var windows=new List<IntPtr>();
                EnumWindows(delegate(IntPtr handle, IntPtr arg) {
                    int owner;
                    GetWindowThreadProcessId(handle,out owner);
                    if(owner==pid && IsWindowVisible(handle)){
                        var name=new StringBuilder(80);
                        GetClassName(handle,name,name.Capacity);
                        if(name.ToString()=="Chrome_WidgetWin_1")windows.Add(handle);
                    }
                    return true;
                },IntPtr.Zero);
                if(windows.Contains(GetForegroundWindow()))return true;
                if(activate && windows.Count>0 && !browser.HasExited){
                    AllowSetForegroundWindow(pid);
                    if(windows.Count==1)SetForegroundWindow(windows[0]);
                }
                return windows.Contains(GetForegroundWindow());
            }
        } catch(ArgumentException){} catch(InvalidOperationException){} catch(System.ComponentModel.Win32Exception){}
        return false;
    }
}
