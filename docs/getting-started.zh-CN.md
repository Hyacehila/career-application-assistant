# 开始使用

[English](getting-started.md) | 简体中文

## 运行 Windows 工作台

请准备 Windows x64、.NET Framework 4.8、WebView2 Evergreen 运行时和 Google Chrome。将完整 ZIP 解压到可写目录，保留同目录下的 DLL、配置文件和 `resources`，双击 `CareerDesk.exe`。如果只有源码，请先按[开发指南](development.zh-CN.md)构建。

在“模型服务”中核对端点、模型名称和密钥。模型调用可能收费。通过“我的资料”维护两份简历并选择附件。导入前请了解[数据处理范围](security-and-privacy.zh-CN.md)。具体步骤见[桌面使用说明](../app/browser-agent/windows/使用说明.md)。

## 配置 Codex 工作区

仅在使用 Codex 发现岗位或填写表单时需要这一步。在仓库根目录打开 PowerShell，然后运行

```powershell
pwsh -NoProfile -File .\scripts\Initialize-PrivateOverlay.ps1
```

初始化只创建缺少的文件，不覆盖已有资料。

| 文件 | 用途 |
| --- | --- |
| `private/resume_materials_net.md` | AI / Agent 方向资料 |
| `private/求职资料库_央企科技_金融科技版.md` | 央企科技 / 金融科技方向资料 |
| `private/job_search_preferences.md` | 发现岗位时的范围、偏好和排除项 |

将占位内容替换成已核对的事实和明确授权。附件放在 `private/` 内，在对应资料中写明相对路径。可用下列命令检查资料结构和附件路径。

```powershell
pwsh -NoProfile -File .\scripts\Test-PrivateWorkspace.ps1
```

从仓库根目录启动 Codex，在 Settings → Computer use 中连接 Chrome 扩展。阅读[申请工作流](application-workflow.zh-CN.md)后再操作真实招聘页面。
