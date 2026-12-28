# Changelog / 变更记录

All notable changes will be recorded here. 重要变更将记录在此。

## [0.6.5](https://github.com/Hyacehila/career-application-assistant/releases/tag/v0.6.5) · 2026-12-28

- CareerDesk now asks the model whose details a field needs before filling ambiguous names and addresses. / 工作台会结合栏目、相邻问题和选项，请模型判断姓名或地址应填写谁的资料。
- The agent rechecks the page after each response and retries only missing or malformed decisions. / 收到模型答复后重新读取页面，只重问漏答或格式异常的项目。
- The workbench lists individual privacy decisions and identifies the person whose name needs review. / 工作台分别列出需本人决定的隐私声明，并标明需要核对谁的姓名。
- Resume uploads require a matching file and a fresh receipt. Duplicate file cards prompt review. / 简历上传后核对目标文件与本次上传回执，发现重复文件卡片时提示复核。
- Fixed false conflicts on country prompts and incorrect required flags on masked optional fields. / 修复国家选择提示误报冲突及选填项因连续星号被误判为必填的问题。

### Earlier changes included in this first release / 首次发布包含的前期变更

- Retired the Web board, mail synchronization, and mail review queue. CareerDesk keeps its local archive. / 移除 Web 看板、邮箱同步与邮件复核队列，保留 CareerDesk 本机投递归档。
- Removed the secondary browser benchmark and its CLI dependency. / 移除备用浏览器引擎对比测试及其命令行依赖。
- Added a private job-search preference contract and filter-first, detailed-JD discovery without fixed listing quotas. / 新增私有岗位偏好契约，并将岗位发现改为筛选优先、深入阅读 JD 且不设固定数量配额。
