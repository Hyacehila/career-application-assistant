# CareerDesk Windows

Electron 工作台使用本机 Google Chrome。每个申请任务独立绑定岗位链接、资料版本和浏览器标签页。模型观察页面、选择一个工具动作，再从更新后的页面读取状态。支持 Browser Use 官方 TypeScript SDK 和 Vercel agent-browser，由同一模型决策循环驱动。

## 开发与构建

在本目录执行 `pnpm install --frozen-lockfile` 和 `pnpm test`。需要 Node.js 24、pnpm、Windows x64、Google Chrome 和 .NET Framework 4.x。执行 `pwsh -File windows/build-electron.ps1`，命令会返回生成的 ZIP 路径。

## 模型配置

在工作台的“模型服务”页面设置请求端点、模型名称、密钥及请求格式。GPT、DeepSeek 预设使用 OpenAI Chat Completions，自定义服务可选该格式或 Anthropic Messages。配置由 Windows DPAPI 加密保存到当前用户的本机目录。打包脚本从明确列出的程序文件和锁定依赖构建。

模型服务收到字段键、网页控件的标签和状态，以及脱敏操作历史。候选人资料值、附件路径、表单当前值和页面正文保留在本机。网页标签可能含站点自定义信息，模型端点可以选用本机服务。

## 验证

`pnpm test` 用模拟模型、隔离的系统 Chrome 和本机合成表单检查两种引擎的页面字段、草稿保存、提交计数和模型输入。构建并解压 ZIP 后，可运行 `pnpm test:package <解压目录>/CareerDesk.exe` 检查桌面成品。

需要比较真实模型表现时，运行 `pnpm test:live <解压目录>/resources/agent/CareerDesk.exe`。该命令读取本机保存的模型配置，并用合成资料调用配置的服务。
