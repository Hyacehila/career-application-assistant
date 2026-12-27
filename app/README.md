# CareerDesk

The [Windows workbench](browser-agent/README.md) lives in `browser-agent/`. The UI in `desktop/` runs in WebView2. The Windows host, browser engine, packaging scripts and synthetic regression fixtures are in `windows/` under the same project.

- [Windows user guide](browser-agent/windows/使用说明.md)
- [Build and test from the repository root](../docs/development.md)
- [Desktop validation notes](browser-agent/VALIDATION.md)

The [Python tests](tests/test_public_scripts.py) in `app/tests/` check the public repository, documentation and private workspace initialization with synthetic fixtures. Running the packaged app does not require Python.

## 中文

[Windows 工作台](browser-agent/README.md)位于 `browser-agent/`。其中 `desktop/` 包含 WebView2 界面，`windows/` 包含 Windows 宿主、浏览器引擎、打包脚本及模拟回归样本。

请参阅[使用说明](browser-agent/windows/使用说明.md)、[开发指南](../docs/development.zh-CN.md)和[验收记录](browser-agent/VALIDATION.md)。`app/tests/` 中的 Python 测试使用虚构数据检查公开文档、发布规则和私有工作区初始化。运行成品无需安装 Python。
