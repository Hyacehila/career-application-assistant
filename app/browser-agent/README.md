# CareerDesk Windows

CareerDesk 在 Windows x64 本机运行。工作台通过 WebView2 显示资料编辑、模型配置和多标签监看界面。实际填写使用 Browser Use 的 TypeScript SDK（`@browser_use/pi`）和系统 Google Chrome。使用者提供模型服务，登录、验证与最终提交都由本人完成。参见[使用说明](windows/使用说明.md)和[验收记录](VALIDATION.md)。

## 桌面架构

- `windows/CareerDesk.cs` 和 `WebWindow.cs` 创建 WinForms 窗口，使用系统的 WebView2 Evergreen Runtime。虚拟主机仅映射 `resources/app`，主窗口和登录提醒各自只允许加载对应的本地页面。两个窗口通过 `desktop/bridge.js` 访问各自允许的操作。
- `windows/LocalServices.cs` 管理 Windows 用户的 DPAPI 存储、文件对话框和前台窗口检查。`ModelTransport.cs` 使用系统网络设置发送模型请求，禁用 Cookie 和重定向。模型端点和密钥的绑定由本机任务管理器检查。
- 随包的 Node.js 启动 `windows/desktop.mjs` 管理任务和模型调用，再按需启动独立的 `windows/session.mjs` 填写进程。进程间通过标准输入输出传递消息，工作台无需启动本地 HTTP 服务。关闭应用会结束任务，保留真实申请页供本人复核。

## 申请工作台

工作台默认客户区为 984 × 692。申请列表按状态排列，优先显示等待登录、处理字段或恢复连接的申请。可以搜索岗位和公司、筛选状态，或从对应行删除一份申请。岗位与公司取自当前申请流程的可见招聘标题和网页标题。名称不足时显示域名及申请序号。标题只用于本机展示，不作为候选人事实。

选择一行打开申请详情，可分别查看需要到 Chrome 处理的事项、能直接补充的字段和选填建议。默认展开全部待处理字段和最近的填写记录，升级保留已保存的显示偏好。返回列表保留筛选条件和滚动位置。详情页可结束会话或在本人确认投递后归档。

引擎仍保留原始控件计数。工作台将可明确配对的年月和起止年月合并为问题计数。人工清单基于最终观察到的字段状态与对应原因生成。暂停、断线或等待模型期间的未完成控件不会被列成整张待办清单。

## 简历、设置与投递归档

“我的资料”以固定字段和整段经历组织内容。两个版本仍沿用原有加密文件。籍贯和户籍地共用一项资料，现居地与家庭住址分别保存。资料真实性声明的授权只由用户在基本信息中设置。新版不再显示导入的补充区。旧版已有的预计毕业时间、意向部门、技能方向等会归入相应栏目，空白简历不增加这些行。不能归类的扩展项可随资料读写，但不会进入桌面新建的申请任务。留空的字段不作为填写依据。

点击“导入简历”后由用户选择 Markdown、Word 或 PDF，核对服务后点击“开始识别”。[文件读取线程](windows/resume-reader.mjs) 使用 [word-extractor](https://github.com/morungos/node-word-extractor) 与 [unpdf](https://github.com/unjs/unpdf) 在本机提取文本，扫描页由 [Windows OCR](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrengine) 辅助识别。主进程通过已保存的模型配置发送所选文件的正文和字段结构，可能产生费用。[导入模块](windows/resume-import.mjs) 对照原文核实候选值，在本机与当前简历比对。已有不同值的项目需要勾选才能替换。导入无法设置附件或授权。文件大小上限为 16 MB，PDF 最多 40 页，正文最多 12 万个字符。

命令行指定资料文件仍使用原有的本机结构化 Markdown 入口，不触发模型导入。自动填写过程不会读取上传附件来推断答案。

“设置”管理 Chrome 接管开关和五项界面偏好。接管开关首次使用默认关闭，状态单独加密保存在 `browser.bin` 中，重启时沿用。恢复默认界面偏好不会改变它。`desktop/settings.js` 只在本机 WebView2 的本地存储中保留置顶、字段展开数量、填写记录、默认归档视图和动效设置。浏览器授权状态不会保存为偏好。

删除或归档会等待对应填写进程释放标签页，保留网页和其他任务。只有本人确认已投递后才允许归档或补录。`windows/archive.mjs` 限定元数据和投递阶段，`LocalServices.cs` 在 `%LOCALAPPDATA%\CareerDesk\archive.bin` 中进行单条更新、版本冲突检查和加密写入。关闭应用后仅保留已归档记录，活动任务列表随本次会话结束。

## 工作方式

- 默认使用独立 Chrome。可在“设置”的“浏览器连接”中启用[原生授权连接](https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session)。`windows/existing-chrome.mjs` 从 Chrome 标准用户目录读取本机连接信息，仅在启动主 Chrome 任务后连接。按完整 HTTPS 地址定位唯一标签页，续填再核对原 `targetId`。拒绝或超时后不会切换到其他浏览器。
- 每个接管任务持有标签页写入锁。跨工具交接使用“暂停并释放”和“重新接管并填写”。断开时取消模型请求、移除页面监听并分离调试会话。不同客户端没有共享互斥协议，事件检测无法识别所有并发写入。已接管的主 Chrome 不使用请求拦截、模拟焦点或窗口置前。

- 各任务绑定自己的链接、资料版本和 Chrome 标签页。遇到登录时只暂停相关任务，确认后重新观察当前页面。不能确认仍属原岗位的跳转会暂停。跨域表单、封闭组件、画布控件或无法可靠定位的页面可能需要手动处理。
- 执行器读取无障碍树、控件周边 DOM、分组、已选状态和可用动作。模型负责初始规划、语义匹配和遇阻后的判断。对可明确执行的动作，在本机逐个操作、重新读取和校验。新增一行经历或选项重绘时，无需为相同申请步骤重新规划整页。
- [字段归属判断](windows/form-context.mjs) 将分栏姓名、同名问题、邮编与国家、分离式简历上传区、掩码和独立声明的疑点合并给模型。每批最多 12 项，只返回各编号的用途或类别。漏答、重复编号、格式错误只重问一次，明确要求复核的项目直接保留。控件、栏目或选项变化后重新判断。程序在本机查找资料值、检查已有答案，核实唯一文件和上传回执。模型的分类结果不能授权勾选或提交。
- 教育资料通过 [education.mjs](windows/education.mjs) 合并同一条记录内的学历和学位。[资料编辑和填写](windows/profile.mjs) 共用经历排序，在读优先，然后按结束时间和开始时间倒序，日期相同时保持原顺序。填写时只从首条教育经历取得最高学历、学校和专业。旧版只有单校字段时会转为一段记录。导入、预填核对、选项匹配与同校经历的辨认共用本科和学士、研究生和硕士、博士研究生和博士的对应关系。资料含有学科名称时保留原值，网页分栏时可共用同一项资料。
- 进入下一段、保存草稿、填写真实性声明和结束前，另用隔离环境检查同源内嵌表单、开放的 Shadow DOM、受控面板和普通字段遗漏的说明。找到可处理的问题时，[Browser Use Pi](https://github.com/browser-use/browser-use-pi) 的 `BrowserUse.run` 会调度受限工具，在每次动作后重新观察。普通表单重新出现时交回原流程，保留已核对的字段、经历顺序和附件状态。
- 智能体可查看局部说明、展开关联栏目、打开和搜索菜单、滚动选项、选择、填写、等待或暂留问题。模型只接收工具允许的字段编号和名称。实际操作前须在同一标签页核对控件、所属区域和选项，完成校验可以驳回过早结束的决定。软件不向模型开放截图、视觉分析、任意脚本、终端、文件系统或任意跳转。站点自绘、封闭的 Shadow DOM、跨域组件及异步校验仍可能需要人工检查。
- 模型只能从给定工具和资料键中选择。模型的字段匹配结果需要在当前行、当前控件核实。不同措辞的普通单选可由模型给出同义写法，只有与资料唯一对应时才选择。禁用项、敏感冲突、缺少依据的事实和额外授权留给本人处理。草稿成功需有对应回执。
- 主浏览器模式会在本机核对预填值。独立区号和号码各自处理。常用格式相同的直接保留，内容一致但分隔方式存疑时，模型只看到字段类别和脱敏的格式，决定保留或交给本人复核。模型返回后再次读取页面，禁止用旧决定改写现值。姓名、号码或区号等确定不符时立即停止并释放。
- 两份用户资料都为空时，“保存并自动检查”会请求所选模型，随后用随包模拟申请页、虚构资料和临时附件验证浏览器填写。检查既核对最终答案，也检查实际决策次数、未预期操作和提交尝试。测试替身只在开发用例里使用。工作台没有单独的演练入口。

## 配置与数据

模型服务的请求格式和完整 URL 始终可见。厂商预设在 [model.mjs](windows/model.mjs) 统一维护。切换时优先加载该服务上次保存的配置，恢复预设需再次保存才会生效。自定义端点默认使用 OpenAI Chat Completions，按用户输入的完整地址发送，不追加路径。

| 服务与接口文档 | 默认模型 | 请求格式 |
| --- | --- | --- |
| [OpenAI](https://developers.openai.com/api/docs/models/gpt-6-luna) | `gpt-6-luna` | OpenAI Chat Completions |
| [DeepSeek](https://api-docs.deepseek.com/zh-cn/) | `deepseek-flash` | OpenAI Chat Completions |
| [阿里云百炼](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions) | `qwen3.8-flash` | OpenAI Chat Completions |
| [月之暗面](https://platform.moonshot.cn/docs/api/chat) | `kimi-k3.1-pro` | OpenAI Chat Completions |
| [智谱](https://docs.bigmodel.cn/api-reference/模型-api/对话补全) | `glm-5.3-flash` | OpenAI Chat Completions |
| [Google](https://ai.google.dev/gemini-api/docs/openai) | `gemini-helium` | OpenAI Chat Completions |
| [Anthropic](https://platform.claude.com/docs/en/about-claude/models/overview) | `claude-sonnet-5-6` | Anthropic Messages |

OpenAI Chat Completions 发送 `reasoning_effort: "low"`。[Anthropic Messages](https://platform.claude.com/docs/en/build-with-claude/effort) 发送 `output_config.effort: "low"`。兼容端点不接受推理参数时，可手动选择“OpenAI 兼容（基础参数）”。该选项沿用 OpenAI 消息和认证格式，请求体只保留 `model` 和 `messages`，不会自动改用其他格式重试。

简历识别请求包含所选文件正文。自动填写请求包含字段键、网页标签、候选项、分组和操作状态。资料取值与附件路径由本机执行器解析。网页文字可能包含站点显示的个人信息，应使用可信端点。程序按当前 Windows 用户使用 [DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) 分别加密资料与模型配置。手输和已存密钥均绑定服务及去除首尾空白后的完整端点，禁止跟随重定向。渲染进程读取设置时只获得是否有密钥的标记。

构建不依赖任何个人配置。脚本先复制指定资源，再独立核对暂存目录的文件列表、链接和疑似密钥。测试资料、开发脚本、私有文件、用户目录和凭据库均不在发布清单中。随包自检页只包含虚构数据。实际分发前还须执行仓库的公开发布检查。忽略规则和内容扫描无法替代凭据轮换与人工审查。

## 开发与验证

命令行文件启动沿用显式选项，未指定 `--existing-chrome` 时使用独立 Chrome。命令行启动本身不会覆盖桌面版的选择。运行 `CareerDesk.exe --apply <资料.md> <申请页完整地址> --existing-chrome` 时使用当前配置的模型，可能产生费用。仅该模式在标准输出重定向时提供进度、错误码和数量，不包含字段值、地址或附件路径。应用不会自动批准 Chrome 弹窗。

开发和测试使用 Windows x64、.NET Framework 4.8、PowerShell 7.2 或更高版本、Node.js 24 x64、pnpm 10、Google Chrome 和 [WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。以下命令在本目录运行。

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm test --variant --nested --blur --stale --gaps
pnpm test --variant --partial
pnpm test --stale --intervene
pnpm test --single --rapid-switch --stale --nested
pnpm test --alternate-facts
pnpm test --review-fields
pnpm test:completion
pnpm test:guards
pnpm test:tools --extended
pnpm test:forms --complex
pnpm test:forms --dynamic
pnpm build
```

构建脚本使用 .NET Framework 自带的 x64 编译器，编译扫描件识别需要安装 Windows 10 或 11 SDK 的 UnionMetadata。首次构建从 NuGet 获取指定版本的 Microsoft.Web.WebView2 SDK，另从上游仓库获取 Node.js 与 saxes 的许可证，缓存到仓库的 `.local/desktop-build`。每次构建在独立目录生成 `CareerDesk-<版本>-WebView2-win-x64.zip`，采用 ZIP 的 `SmallestSize` 压缩。分发包保留 x64 加载器、WinForms 接口、许可证、Node.js、简历解析器和填写引擎。目标电脑使用共享 WebView2 运行时，无需安装 Node.js、Windows SDK 或 Office。

第一项测试在隔离的 Chrome 内用两个标签页核对校招页面。第二项基于同一个页面改写栏目与问题、增加 DOM 层级、模拟失焦和资料缺口，补充后复核顺序与页面值。其中 `--stale` 会在模型核对同义选项时关闭菜单，并在年份选项定位后、点击前移除菜单，检查能否在同一条经历中找到新选项。第三项验证多选能补全已有子集，并保留冲突的预填答案供人工复核。第四项在模型判断期间人工选择答案，分别验证与资料相同和冲突的情况。上述测试均使用确定性的测试回复，适合回归定位。构建命令输出 ZIP 路径。

连续切换测试会让同一搜索框丢失两次输入，再在点击前移除候选列表。`pnpm test:completion` 在内存中模拟填写、联动清空和重新观察，核对同校多条经历、日期与成绩区间、预填冲突、重复选择、真实性声明和下一步的处理。它无需 Chrome 或模型服务。

测试命令 `test:guards` 在同一校招页验证错误工具、暂停、已有值冲突、延迟回滚、内嵌登录、补资料、虚拟列表和说明文字。`test:tools` 用 Browser Use Pi 分别测试普通页面和控件重绘时的补填流程。`--extended` 还会在内嵌表单中检查搜索、多选和保留人工输入。打包时由 esbuild 保留浏览器接口、智能体、工具校验和运行钩子。模型请求走工作台既有服务，关闭遥测、录制和上下文摘要。程序包不带另一套提供商目录、研究工具或脚本执行工作进程。

`pnpm test --alternate-facts` 检查不同的经历字段名、排名表达和课程说明。`pnpm test --review-fields` 用两份虚构资料验证缺少指定日期、缺少确认和区间重叠时的复核清单。年月分栏仍按两个必填控件统计，同时缺少时合并显示为一道问题。

`pnpm test:forms` 覆盖基本表单、经历排序、敏感值冲突、中间步骤、薪资和日期。使用 `--complex` 测试分批出现的附加问题和多次保存草稿，使用 `--dynamic` 测试登录、异步重绘、分组、授权和独立滚动面板。另可分别用 `--adaptive`、`--semantic`、`--search` 检查布局变体、字段匹配和下拉搜索。各模式都使用两个隔离测试标签页。

解压 ZIP 后，用最外层的可执行文件测试。把下例的程序路径替换为实际解压位置。测试输出放在本地忽略目录。

```powershell
$exe = '.\CareerDesk\CareerDesk.exe'
pnpm test:package $exe ..\..\.local\desktop-tests\workbench --workbench
pnpm test:package $exe ..\..\.local\desktop-tests\workspace --workspace
pnpm test:package $exe ..\..\.local\desktop-tests\resume --resume-import --office-samples
pnpm test:package $exe ..\..\.local\desktop-tests\credentials --key-guards
pnpm test:package $exe ..\..\.local\desktop-tests\existing --applications --existing
pnpm test:package $exe ..\..\.local\desktop-tests\recovery --reuse --recover
pnpm test:package $exe ..\..\.local\desktop-tests\applications --applications --reuse --complex
pnpm test:package $exe ..\..\.local\desktop-tests\focus --focus
pnpm test:live $exe ..\..\.local\desktop-tests\live --reuse
pnpm test:live:variant $exe --stale --output=../../.local/desktop-tests/live-variant
pnpm test:live:tools $exe --extended
```

- `--workbench` 使用本机模拟申请检查岗位标题、任务排序、筛选与搜索、长列表键盘导航、返回定位、选填建议、年月补充、只读附件提示、窄窗口及放大显示。
- `--key-guards` 用不同的回环端点和虚构密钥检查换服务、端口、路径、请求格式、重定向、存储和工作台页面权限。仅在测试进程中启用 WebView2 的本机调试端口。
- `--workspace` 用隔离的本机资料验证界面偏好、旧字段读写、多段经历、运行中删除、未完成归档保护、写入失败恢复、看板与表格、搜索、筛选和完整重启。
- `--applications --existing` 为测试程序单独指定临时用户目录，使用第二个 CDP 客户端模拟其他工具。检查默认开关、重复链接、同时接管两个不同标签页、暂停、取消、外部输入、区号冲突及释放后的登录恢复。测试不会访问实际用户的 Chrome 配置。
- `--resume-import` 测试简历识别、取消、预览、资料冲突、排序、保存与重新加载。可选的 `--office-samples` 使用独立的 Word 测试实例制作虚构 DOC、DOCX、文字 PDF 和扫描 PDF 样本。测试只连接本机模拟模型。
- `--applications` 在隔离目录验证已经录入资料的工作流。包括命令行结构化 Markdown 读取、资料保存失败恢复、登录提醒、本次申请的补充附件、重新启动和恢复 Chrome。`--complex` 加测两份虚构申请的并行填写和草稿回执。
- `--recover` 用隔离服务模拟连接正常但不能决策的模型，以及中途暂停、登录确认和标签页关闭。只处理自检页。
- `--focus` 在交互式桌面用独立的 Windows 前台进程检查验证最小化恢复和标签页切换。在非交互桌面可用 `--no-foreground` 验证无法确认前台时会提示用户。两个条件分别判断。
- `test:live` **会产生实际 API 费用**。它只使用当前用户已保存的官方 GPT-6 Luna 配置。真实服务参与连接和并行决策，申请页与资料均为虚构。测试另行在内存中核对解压目录是否包含该凭据。只对可信的本机构建运行此命令。
- `test:live:variant` **也会产生实际 API 费用**。通过同一凭据读取逻辑和官方端点验证当前源码。它只运行一张虚构申请页，同时改变栏目标题、日期问法和 DOM 层级，预选部分多选答案并模拟菜单失焦。测试独立检查网页结果，任何错项均报失败。只对可信的本机构建运行此命令。
- `test:live:tools` **会产生实际 API 费用**。它用官方模型和虚构资料，在两个独立 Chrome 实例中分别测试普通场景与现场干扰，记录连接、模型调用和整个补填阶段的耗时。两个场景均使用模拟申请页。
