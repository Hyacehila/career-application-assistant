# Windows 双引擎验证

## 同题对照

在 Windows 的系统 Chrome 中，Browser Use SDK 与 Vercel agent-browser 分别打开相同的本机动态表单。每次独立调用同一 GPT 模型决定下一步。测试程序核对四个字段的 DOM 值、服务端收到的草稿和提交计数。账号资料使用虚构数据。

一次完整对照中，两种引擎都是 8 个决策回合，均核对 4/4、站点草稿一致、最终提交为零。Browser Use 用时 12.0 秒，Vercel agent-browser 用时 11.5 秒。测试表单包括进入编辑态、展开折叠栏目和学历下拉。较早轮次中 Browser Use 有一次动作被本地执行限制拒绝。这些观测不足以判定跨网站表现的优劣。

## 成品包

从 ZIP 解压启动 CareerDesk.exe，使用隔离的 Windows 数据目录和系统 Chrome。验证干净环境默认为空密钥、模型配置的 DPAPI 存储、OpenAI 与 Anthropic 两种请求格式，以及两个引擎并行绑定不同资料、关闭其中一个任务后另一标签页仍可读。协议测试使用本机模拟端点，真实模型对照使用 OpenAI。

运行命令和依赖见 README.md。真实招聘网站的草稿和上传回执需在对应岗位的登录态中分别核实。
