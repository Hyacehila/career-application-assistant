using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal class WebWindow : Form {
    const string Host = "careerdesk.invalid";
    readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
    readonly string address;
    readonly bool reminder;
    protected override bool ShowWithoutActivation { get { return reminder; } }

    internal WebWindow(bool isReminder) {
        reminder = isReminder;
        address = "https://" + Host + (reminder ? "/login.html" : "/index.html");
        Text = reminder ? "CareerDesk 登录提醒" : "CareerDesk · 求职工作台";
        BackColor = reminder ? Color.FromArgb(229,242,231) : Color.FromArgb(246,249,245);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96,96);
        if (reminder) {
            FormBorderStyle = FormBorderStyle.None;
            TopMost = true;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            ClientSize = new Size(352,172);
        } else {
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(984,692);
            MinimumSize = new Size(760,600);
        }
        web.DefaultBackgroundColor = BackColor;
        Controls.Add(web);
    }

    internal async Task LoadPageAsync(CoreWebView2Environment env, Action<string,string> onRequest) {
        await web.EnsureCoreWebView2Async(env);
        if (IsDisposed) return;
        var core = web.CoreWebView2;
        web.AllowExternalDrop = false;
        var settings = core.Settings;
        settings.AreDefaultContextMenusEnabled = false;
        settings.AreDevToolsEnabled = false;
        settings.AreHostObjectsAllowed = false;
        settings.IsSwipeNavigationEnabled = false;
        settings.IsStatusBarEnabled = false;
        settings.IsGeneralAutofillEnabled = false;
        settings.IsPasswordAutosaveEnabled = false;
        if (reminder) settings.IsZoomControlEnabled = false;

        // Map only static UI assets. Each window speaks its own protocol and
        // may only navigate or reload its exact entry point, never a job site.
        core.SetVirtualHostNameToFolderMapping(Host, Path.Combine(Application.StartupPath, "resources", "app"),
            CoreWebView2HostResourceAccessKind.Deny);
        core.NavigationStarting += (s, e) => e.Cancel = e.Uri != address;
        core.FrameNavigationStarting += (s, e) => e.Cancel = true;
        core.NewWindowRequested += (s, e) => e.Handled = true;
        core.LaunchingExternalUriScheme += (s, e) => e.Cancel = true;
        core.DownloadStarting += (s, e) => e.Cancel = true;
        core.PermissionRequested += (s, e) => e.State = CoreWebView2PermissionState.Deny;
        core.WindowCloseRequested += (s, e) => BeginInvoke(new Action(Close));
        core.WebMessageReceived += (s, e) => {
            if (e.Source != address || core.Source != address) return;
            var objects = e.AdditionalObjects;
            var file = !reminder && objects != null && objects.Count == 1 ? objects[0] as CoreWebView2File : null;
            // Only a genuine OS-backed File from the picker can supply a path.
            onRequest(e.WebMessageAsJson, file == null ? null : file.Path);
        };
        core.Navigate(address);
    }

    internal void Post(string message) {
        if (!IsDisposed && web.CoreWebView2 != null && web.CoreWebView2.Source == address)
            web.CoreWebView2.PostWebMessageAsJson(message);
    }
}
