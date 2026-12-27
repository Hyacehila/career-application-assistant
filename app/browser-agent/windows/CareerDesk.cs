using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using MessageData = System.Collections.Generic.Dictionary<string, object>;

internal sealed class CareerDesk : WebWindow {
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 32000000 };
    readonly SemaphoreSlim writes = new SemaphoreSlim(1);
    readonly SemaphoreSlim profiles = new SemaphoreSlim(1);
    readonly ModelTransport transport = new ModelTransport();
    CancellationTokenSource ocrStop;
    int ocrId;
    CoreWebView2Environment environment;
    WebWindow reminder;
    Process controller;
    StreamWriter input;
    bool closing;

    [STAThread]
    static void Main(string[] args) {
        if (args.Length == 1 && args[0] == "--profile-request") {
            LocalServices.ProfileRequest();
            return;
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            object initial = null;
            if ((args.Length == 3 || (args.Length == 4 && args[3] == "--existing-chrome")) && args[0] == "--apply")
                initial = new { file = Path.GetFullPath(args[1]), url = args[2], useExistingChrome = args.Length == 4 };
            Application.Run(new CareerDesk(initial));
        } catch (Exception) {
            MessageBox.Show("无法启动工作台。请完整解压软件并检查 .NET Framework 和 WebView2 运行环境。", "CareerDesk");
            Environment.ExitCode = 1;
        }
    }

    CareerDesk(object initial) : base(false) {
        Shown += async (s, e) => {
            try {
                environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(LocalServices.Home, "WebView2"));
                if (closing) return;
                StartController();
                Send(new { kind = "init", initial });
                await LoadPageAsync(environment, (request, file) => Send(new { kind = "ui", view = "main", request, file }));
            } catch (WebView2RuntimeNotFoundException) {
                Fail("未找到 Microsoft Edge WebView2 运行时。请安装 Evergreen Runtime 后重试。\nhttps://developer.microsoft.com/microsoft-edge/webview2/");
            } catch (Exception) {
                Fail("无法加载工作台。请完整解压软件，检查 WebView2 运行时和本机资料目录。");
            }
        };
        FormClosing += Shutdown;
    }

    void Fail(string message) {
        if (closing || IsDisposed) return;
        Environment.ExitCode = 1;
        MessageBox.Show(this, message, "CareerDesk", MessageBoxButtons.OK, MessageBoxIcon.Error);
        Close();
    }

    void StartController() {
        string root = Path.Combine(Application.StartupPath, "resources", "agent");
        var start = new ProcessStartInfo(Path.Combine(root, "runtime", "node.exe"), "windows/desktop.mjs") {
            WorkingDirectory = root, CreateNoWindow = true, UseShellExecute = false,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = LocalServices.Utf8, StandardErrorEncoding = LocalServices.Utf8
        };
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        start.EnvironmentVariables.Remove("NODE_PATH");
        controller = Process.Start(start);
        controller.BeginErrorReadLine();
        input = new StreamWriter(controller.StandardInput.BaseStream, LocalServices.Utf8);
        ReadController(controller.StandardOutput);
    }

    async void Send(object message) {
        if (closing) return;
        try {
            string line = json.Serialize(message);
            await writes.WaitAsync();
            try {
                if (closing) return;
                await input.WriteLineAsync(line);
                await input.FlushAsync();
            } finally { writes.Release(); }
        } catch (Exception) { Fail("工作台通信中断，请重启程序。"); }
    }

    async void ReadController(StreamReader output) {
        try {
            while (!closing) {
                string line = await output.ReadLineAsync();
                if (line == null || closing) break;
                var message = json.Deserialize<MessageData>(line);
                switch ((string)message["kind"]) {
                    case "ui":
                        var target = (string)message["view"] == "main" ? this : reminder;
                        if (target != null) target.Post((string)message["message"]);
                        break;
                    case "reminder": UpdateReminder((string)message["state"]); break;
                    case "progress":
                        try { if (Console.IsOutputRedirected) Console.WriteLine(line); }
                        catch (IOException) { /* A closed diagnostic reader must not interrupt the workbench. */ }
                        break;
                    case "native": NativeRequest(message); break;
                    case "cancel":
                        if (ocrStop != null && ocrId == (int)message["id"]) ocrStop.Cancel();
                        else transport.Cancel((int)message["id"]);
                        break;
                    default: throw new InvalidDataException();
                }
            }
        } catch (Exception) { /* Do not surface data from the private pipe. */ }
        Fail("本机任务服务已退出，请重新启动工作台。");
    }

    async void NativeRequest(MessageData message) {
        int id = (int)message["id"];
        object result = null;
        string error = null;
        try {
            var data = (MessageData)message["data"];
            switch ((string)message["method"]) {
                case "profile":
                    await profiles.WaitAsync();
                    try {
                        var values = await Task.Run(() => LocalServices.Profile(data));
                        // A save acknowledgement needs no copy of the encrypted store's contents.
                        if ((string)data["action"] != "save" && (string)data["action"] != "saveModels" && (string)data["action"] != "changeArchive")
                            result = values;
                    }
                    finally { profiles.Release(); }
                    break;
                case "pick":
                    // Modal dialogs must run outside the WebView2 event callback.
                    await Task.Yield();
                    if (!closing) result = LocalServices.PickFile(this, (string)data["kind"]);
                    break;
                case "foreground":
                    result = LocalServices.Foreground((int)data["pid"], (bool)data["activate"]);
                    break;
                case "model":
                    result = await transport.PostAsync(id, data);
                    break;
                case "ocrPdf":
                    if (ocrStop != null) throw new InvalidDataException("正在停止上一次文字识别，请稍后重试。");
                    ocrId = id;
                    using (ocrStop = new CancellationTokenSource(TimeSpan.FromMinutes(2))) {
                        try { result = await PdfOcr.Read((string)data["file"], json.ConvertToType<int[]>(data["pages"]), ocrStop.Token); }
                        finally { ocrStop = null; }
                    }
                    break;
                default: throw new InvalidOperationException();
            }
        } catch (Exception e) {
            error = (string)message["method"] == "model" ? "MODEL_CONNECTION" :
                e is InvalidDataException ? e.Message :
                (string)message["method"] == "ocrPdf" ? "扫描页识别失败，请检查本机文字识别语言，或选择含文字的 PDF。" : "无法读写本机资料。";
        }
        Send(new { kind = "reply", id, result, error });
    }

    async void UpdateReminder(string state) {
        if (state == "close") {
            if (reminder != null) reminder.Close();
            reminder = null;
            return;
        }
        if (state == "hide") {
            if (reminder != null) reminder.Hide();
            return;
        }
        if (reminder != null && !reminder.IsDisposed) {
            if (!reminder.Visible) reminder.Show();
            reminder.Post("{\"event\":\"login-list\"}");
            return;
        }
        var popup = new WebWindow(true);
        reminder = popup;
        popup.FormClosed += (s, e) => { if (reminder == popup) reminder = null; };
        var area = Screen.FromControl(this).WorkingArea;
        popup.Location = new Point(area.Right - popup.Width - 16, area.Bottom - popup.Height - 16);
        popup.Show();
        try {
            await popup.LoadPageAsync(environment, (request, file) => {
                if (popup == reminder) Send(new { kind = "ui", view = "login", request });
            });
        } catch (Exception) {
            // Login is also actionable from the workbench.
            if (!popup.IsDisposed) popup.Close();
        }
    }

    async void Shutdown(object sender, FormClosingEventArgs args) {
        if (closing) { args.Cancel = controller != null; return; }
        closing = true;
        if (reminder != null) reminder.Close();
        if (ocrStop != null) ocrStop.Cancel();
        transport.Dispose();
        if (controller == null) return;
        args.Cancel = true;
        Hide();
        await Task.Yield();
        try {
            await writes.WaitAsync();
            try { if (input != null) input.Close(); }
            finally { writes.Release(); }
            if (!await Task.Run(() => controller.WaitForExit(30000))) controller.Kill();
        } catch (InvalidOperationException) { }
          catch (IOException) { }
          catch (System.ComponentModel.Win32Exception) { }
        finally {
            controller.Dispose();
            controller = null;
            Close();
        }
    }
}
