# MokaHR 表单填写自动化观察

本文记录对公开招聘流程中 MokaHR 校园申请表的通用观察与安全自动化建议。文档不包含候选人资料、职位答案、附件内容或站点凭据。

## 可稳定抽象的规律

- 页面通常是长单页表单，右侧目录锚点可用于定位模块；经历类模块通过“添加”动态生成记录。
- 普通文本框和文本域可以按字段语义填写；年份、月份、学历、学习形式、排名、城市等通常是自定义下拉，不能把它们当作普通输入框直接写值。
- 选择下拉项后，控件节点和可访问性标识可能重建。每次打开/选择下拉、添加/删除经历后，都应重新定位控件，不能缓存元素索引。
- 起止日期有即时校验。修改日期时先让区间保持合法，再逐项改成目标值；“至今”会移除结束日期，因此应在开始日期设置后再处理。
- 简历上传会触发站点解析，但解析结果只能作为待核对的草稿。真实候选人字段必须来自本地授权资料，不能从附件 OCR、网页自动填充或职位描述推断。
- 经历顺序应由数据层先按结束时间从近到远排序，再逐条写入页面；不能依赖页面默认空行或解析顺序。
- 上传或重新解析后，动态经历行可能被重建：已有日期、角色或文本可能部分保留，部分项目行可能消失，日期也可能回到空值；因此上传是一次表单状态转换，完成后必须重新扫描行数、字段值、日期合法性和顺序，不能只检查上传文件卡片。
- 在本次页面中，动态项目行只显示“添加”入口，未观察到可稳定使用的重排控件；如果页面没有明确的移动/排序能力，自动化不应通过猜测坐标或隐藏 DOM 强行改序，应停在人工确认或经授权的删除后重建边界。
- Moka 的公开 API 文档也把教育、工作和项目经历建模为结构化数组，并分别提供 `startDate`、`endDate`；自定义时间段另有 `now` 标记表示“至今”。这说明自动化层应把“至今”作为独立状态保存，不能把它当成普通结束月份。参见 [Moka API 文档](https://www.mokahr.com/docs/api/english.index.html)。

## 推荐的数据驱动流程

```text
读取授权资料
  -> 规范化日期、空值和字段别名
  -> 经历按结束时间降序排序
  -> 用语义标签定位字段
  -> 普通字段 fill，枚举字段 click + 选择可见选项
  -> 每次动态变更后重新定位
  -> 截图/读取值复核
  -> 停在最终提交之前
```

伪代码如下，实际实现应使用用户已授权的浏览器控制通道，并为每个站点维护字段映射：

```python
def select_custom(label, value):
    field = locate_field_near_label(label)
    click(field)
    click(visible_option_with_text(value))

def fill_period(row, start, end=None, ongoing=False):
    # 先设置结束端或保持一个合法区间，避免即时校验阻断后续操作
    if not ongoing and end is not None:
        select_custom(row.end_year, str(end.year))
        select_custom(row.end_month, str(end.month))
    select_custom(row.start_year, str(start.year))
    select_custom(row.start_month, str(start.month))
    if ongoing:
        check(row.until_now)

def fill_experiences(rows):
    for row in sort_newest_first(rows):
        form_row = add_row_if_needed()
        fill_period(form_row, row.start, row.end, row.ongoing)
        fill_text(form_row.company, row.company)
        fill_text(form_row.title, row.title)
        fill_text(form_row.description, row.description)
        refresh_dom_and_relocate()
```

## 自动化必须具备的保护

1. 只读取明确授权的本地资料；缺失或歧义字段留空或暂停，不猜测。
2. 使用标签、字段容器和可见选项定位，不使用脆弱的全局索引或固定坐标。
3. 每个动作后验证值；动态下拉和经历行变化后重新读取页面状态。
4. 上传采用路径白名单，完成后核对文件卡片/文件名，并确认当前申请不会保留旧简历和新简历两份。
5. 对 `预览并提交`、`确认申请`、`提交申请`、`Apply Now` 等最终动作设置硬阻断；脚本只允许填写、上传和保存草稿。
6. 隐私协议、背景调查、法律事实和自愿披露字段必须走显式授权规则，不能由脚本默认勾选。
7. 记录日志时只记录模块、字段状态和校验结果，不记录身份证件、联系方式、住址、原始邮件或附件内容。

## 本次页面观察结论

本次两个 Shopee 申请页面验证了上述模式：页面结构相同但路由和字段索引不同；经历可动态追加；年月和排名是自定义菜单；排名需要把资料中的比例映射为页面分档；重新解析确实会造成动态项目行、角色和日期的部分丢失或重排；底部按钮虽然是“预览并提交”，仍属于最终提交边界，不能由自动化点击。

当前使用的浏览器控制通道不能安全接管系统文件选择器，因此无法确认对已有简历/照片执行替换上传。附件应由用户在页面上人工替换并核对后，再进行最终复核。
