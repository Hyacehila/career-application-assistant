# 求职投递助手 · CareerDesk

[English](README.md) | 简体中文

CareerDesk 帮你在 Windows 上准备求职申请。工作台能管理两份简历、在 Chrome 中填写申请、提示还需处理的字段，并在最终提交前停下。**请逐项复核并亲自提交。**

## 使用桌面工作台

[下载 CareerDesk v0.6.5 Windows x64 压缩包](https://github.com/Hyacehila/career-application-assistant/releases/download/v0.6.5/CareerDesk-0.6.5-WebView2-win-x64.zip) · [发行说明](https://github.com/Hyacehila/career-application-assistant/releases/tag/v0.6.5)

1. 在 Windows x64 上解压完整程序包，双击 `CareerDesk.exe`。需要本机安装 Chrome 和 WebView2 Evergreen 运行时。
2. 配置模型服务，在“我的资料”中核对简历与附件。导入简历会把所选文件的正文发送给配置的模型服务，可能产生费用。
3. 添加申请链接，选择资料版本。遇到登录、验证或缺失信息时，按提示亲自处理。
4. 在招聘网站确认提交成功后，可在“投递归档”中记录岗位并手动更新阶段。关闭应用会清空活动会话，已归档记录仍保存在本机。

详见[桌面使用说明](app/browser-agent/windows/使用说明.md)。从源码构建请看[开发指南](docs/development.zh-CN.md)。

## 使用 Codex 发现岗位或填写表单

从仓库根目录启动 Codex，按[开始使用](docs/getting-started.zh-CN.md)准备 `private/` 中的资料和偏好。这些文件由你维护，和桌面工作台的数据分开存放。

- **发现岗位**时，提供公司招聘链接和筛选要求。Codex 在指定站点查阅职位详情，列出匹配证据、缺口和覆盖范围。
- **准备申请**时，由你打开招聘页面并明确要求填写。Codex 每次选用一份资料，按[仓库规则](AGENTS.md)处理字段与附件，最后提供脱敏复核摘要。

## 文档和隐私

[文档索引](docs/README.zh-CN.md) · [申请工作流](docs/application-workflow.zh-CN.md) · [安全与隐私](docs/security-and-privacy.zh-CN.md) · [第三方组件](THIRD_PARTY_NOTICES.md)

`private/` 已被 Git 忽略，文件仍需自行保护。请勿公开个人资料、附件、应用数据、模型密钥或招聘页面截图。

## 参与贡献

请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 与[安全策略](SECURITY.md)。最终提交始终由本人复核后操作。

## 开源许可

本项目采用 [MIT License](LICENSE) 发布。各版本的变化详见[变更记录](CHANGELOG.md)。
