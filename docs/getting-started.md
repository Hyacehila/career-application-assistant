# Getting started

English | [简体中文](getting-started.zh-CN.md)

## Run the Windows app

Use Windows x64 with .NET Framework 4.8, WebView2 Evergreen Runtime and Google Chrome. Extract the entire package to a writable directory. Keep the DLLs, configuration files and `resources` together and open `CareerDesk.exe`. If you have source files only, [build the package](development.md) first.

Check the provider, endpoint, model and key in the model settings. Requests may incur charges. Maintain the two profiles and their attachments under “我的资料”. Check [data handling](security-and-privacy.md) before importing a resume. The [desktop guide](../app/browser-agent/windows/使用说明.md) has detailed instructions in Chinese.

## Set up the Codex workspace

This step is only needed for discovery or form filling with Codex. Run the following in PowerShell from the repository root.

```powershell
pwsh -NoProfile -File .\scripts\Initialize-PrivateOverlay.ps1
```

The initializer creates missing files and leaves existing profiles intact.

| File | Purpose |
| --- | --- |
| `private/resume_materials_net.md` | AI and agent roles |
| `private/求职资料库_央企科技_金融科技版.md` | State-owned enterprise technology and financial technology roles |
| `private/job_search_preferences.md` | Discovery scope, ranking preferences and exclusions |

Replace placeholders with verified facts and explicit permissions. Keep attachments inside `private/` and declare relative paths in the matching profile. Check the structure and attachment paths with the following command.

```powershell
pwsh -NoProfile -File .\scripts\Test-PrivateWorkspace.ps1
```

Start Codex from the repository root. Connect the Chrome extension under Settings → Computer use. Read the [application workflow](application-workflow.md) before using a recruitment site.
