# 开发指南

[English](development.md) | 简体中文

## 构建与测试 CareerDesk

在 Windows x64 的仓库根目录运行命令。需要 PowerShell 7.2 以上、.NET Framework 4.8、含 UnionMetadata 的 Windows 10 或 11 SDK、Node.js 24 x64 和 pnpm 10。首次构建会下载 WebView2 SDK 和第三方许可文本。

```powershell
pnpm --dir app/browser-agent install --frozen-lockfile
pnpm --dir app/browser-agent test:completion
pnpm --dir app/browser-agent build
```

打包脚本检查目录内容并输出 ZIP 路径。每次构建都会在 `.local/desktop-build/` 中生成独立目录。清理中间产物前，请保留需要分发和回退的版本。

补填、资料和归档单元测试无需浏览器或模型账号。隔离 Chrome 测试、故障恢复及成品验收命令详见[桌面开发说明](../app/browser-agent/README.md)。`test:live*` 命令会调用配置的模型服务，可能产生费用。

## 验证公开仓库

文档和 PowerShell 脚本测试使用 Python 3.12 以上和 uv，测试资料均为虚构样本。

```powershell
uv sync --locked --extra dev
uv run --locked --extra dev python -m pytest app/tests -q
pwsh -NoProfile -File .\scripts\Test-PublicRelease.ps1 -PolicySelfTest
```

Windows CI 会检查公开文件、运行两套测试并构建 Windows 程序包。发布前按[公开发布检查](security-and-privacy.zh-CN.md#公开发布检查)逐项复核，检查失败时停止发布。
