# 信息源聚合插件（`guyantools.feed-aggregator`）

基于 GuYanTools 插件平台（`schemaVersion: 1.1`、`runtime: worker`、`workerRuntime: pooled`、Remote UI v1）构建的多源信息聚合 Web 插件，支持 **RSS / Atom / RDF / JSON Feed 订阅** 与 **任意公开信息网站抓取（HTML CSS 选择器 / HTML 智能自动提取 / JSON API 映射）**。

首次安装后信息源列表为空，可手动添加订阅、填写网站抓取规则，或导入 OPML / JSON 配置。升级时保留已存储的信息源和文章。

## 页面结构

1. **主页聚合页面（`page:main` 默认视图）**：
   - 聚合所有已启用信息源的内容流，支持关键词搜索、状态筛选（全部 / 未读 / 收藏 / 重点）、信息源类型筛选（RSS / 网页抓取 / JSON 抓取）、排序切换（最新发布 / 未读优先 / 按来源分组）、保存视图、分页浏览与右侧阅读器详情。
   - 支持一键刷新全部信息源、全部标为已读、单条收藏/已读切换、点击来源跳转至该源专属页面，以及通过 `api.system.openExternal` 在系统浏览器打开 HTTPS 原文。
2. **独立信息源页面（每个信息源一个页面）**：
   - 左侧导航栏为每一个已配置的信息源动态提供专属页面入口（显示色标、类型图标、未读计数与异常状态）。
   - 进入单个信息源页面后，展示该源的元信息、同步状态、错误信息、仅刷新本源、本源搜索/筛选/已读以及本源专属文章流；抓取网页时若检测到 `<link rel="alternate">` 订阅源，可一键添加为官方 RSS 源。
3. **设置页面（工作台内置切换）**：
   - **信息源管理**：新增 / 编辑 / 启停 / 删除 RSS、HTML 抓取与 JSON 抓取信息源。支持来源文件夹、自定义请求头、查询参数、分页路径、下一页选择器和 JSON 媒体字段。提供留空网址的智能抓取模板和**立即测试抓取**（实时预览解析结果与自动发现的 RSS）。
   - **定时更新**：在每个信息源的配置里填写 1–1440 分钟的更新间隔，留空关闭。应用运行且插件启用时，宿主每分钟检查一次到期源。定时更新按每个源的间隔推进，关闭应用期间错过的多次更新会合并为一次。定时抓取需要批准 `background.run`、`commands.execute` 和 `network.fetch`。
   - **同步健康和重试**：来源列表显示最近耗时、解析条数、新增条数和连续失败次数。手动、定时和网络恢复刷新使用有限次数指数退避，支持 ETag、Last-Modified 和 304 增量响应。
   - **抓取与阅读偏好**：超时、单源保留条数、每页条数、默认排序、摘要显示，双向同步到宿主 `api.settings`。
   - **关键词规则**：按来源匹配包含和排除关键词，命中后可以自动收藏、标记重点、添加标签或发送应用内通知。
   - **导入导出与缓存**：支持 OPML 2.0 导入/导出、版本化 JSON 备份、导入预览、合并导入、覆盖导入、旧格式迁移和清空文章缓存。JSON 配置包含来源、文章、规则、保存视图、偏好和布局状态。完整备份通过 `system.clipboard` 写入剪贴板，避免 Remote UI 文本长度限制。
4. **首页卡片**：
   - 「信息源动态」（`digest`）为每个已启用的信息源提供一个可横向滚动的标签。切换标签即可查看该源的文章及未读数。
   - 「固定信息源」（`source-digest`）在卡片内选择信息源。同一首页可放置多张，每张独立保存选择。
   - 两张卡片都按可用宽高调整文章列数和每页条数。点击标题栏的同步图标更新当前来源，卡片会显示新增条数或失败原因。标题栏的打开图标按配置打开插件首页。点击文章直接在插件主窗口打开对应正文。

聚合页与信息源页共用文章列表和阅读器。可独立收起信息源栏和文章列表，两栏状态会在重启后恢复。正文随可用空间变宽，窄窗口点开文章后可用「返回列表」切回。页面使用宿主渲染的平台按钮、输入框、下拉、标签页和滚动条，并随主应用切换浅色、深色、普通和亚克力模式。

阅读器支持 Markdown 标题、列表、强调、引用、代码、表格和 HTTPS 链接。支持上一篇、下一篇、`j/k/m/s` 快捷键、复制 Markdown、重点标记和打开文章时自动标记已读。RSS/Atom/JSON Feed 的图片和 enclosure 会显示为安全的外部资源入口。Markdown 图片显示替代文字，订阅正文中的 HTML 以文本呈现。

批准 `system.notifications` 后，手动刷新结果通过应用内通知显示。定时刷新有源更新成功时，发送一条通知汇总成功源数和新增条数。批准 `observability.logs` 后，可在插件管理的日志中查看手动刷新、定时刷新和测试抓取的结果、耗时、解析条数，以及实际刷新的新增条数。

## 本地开发与验证

```powershell
pnpm install
pnpm --dir examples/feed-aggregator run typecheck
pnpm --dir examples/feed-aggregator exec guyantools-plugin doctor --source
pnpm --dir examples/feed-aggregator run test
pnpm --dir examples/feed-aggregator run build
pnpm --dir examples/feed-aggregator run validate
pnpm --dir examples/feed-aggregator exec guyantools-plugin doctor
```

在未打包桌面端调试：

```powershell
pnpm --dir examples/feed-aggregator run dev
```

随后在 GuYanTools 桌面端的「插件管理」中注册 `examples/feed-aggregator` 目录并连接本地开发会话，批准所需权限后启用即可打开「信息源聚合」页面，再在插件内部切换主页、信息源和设置视图。

本地构建后，重新注册 `examples/feed-aggregator`，核对来源和版本。插件会同时申请 `network.fetch` 和可选的 `network.unrestricted`。接受不受限网络权限后，信息源请求无需受应用网络白名单限制。未接受该权限时，仍按宿主的受限网络策略和已配置白名单访问。在线抓取、打开原文和应用通知需要批准各项对应权限。安装后可在插件详情的「权限」页重新调整所有已声明权限。 [Worker 运行方式](../../docs/desktop/plugin-development/DEVELOPMENT.md#谁能执行-worker)
