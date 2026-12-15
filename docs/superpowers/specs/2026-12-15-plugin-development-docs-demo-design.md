# 桌面端插件开发文档与真实 Demo 预览设计

> 日期：2026-12-15
> 状态：已确认，进入实施
> 范围：桌面端插件开发文档中心、完整 Hello 插件源码浏览和沙箱运行预览

## 1. 背景与当前状态

桌面端已有 `/plugins/docs` 路由及 `PluginDevelopmentDocs.vue`，可把仓库 Markdown 渲染为中文文档，并提供搜索、文档导航和页面目录。当前文档数据由页面内静态导入入门、开发流程、API 参考和 Hello 示例 README 组成。

插件平台已有本地插件注册、权限审批、启停、本地开发会话、页面挂载和主题/生命周期处理。插件运行时通过 `window.pluginAPI` 调用主进程白名单 API。示例 `examples/hello-plugin` 已实现 Vue 页面、沙箱 HTML Worker、命令和插件私有存储，但还未纳入已打包桌面应用的运行资源，也未演示工作区读取和网络请求。

本设计复用这些现有能力，不引入 VitePress 到 Electron renderer，也不另造插件运行时。页面结构借鉴 VitePress 一类文档站：分类导航、章节导航、搜索、Markdown 正文和独立示例项目页。

## 2. 已确认决策

1. 文档中心位于 GuYanTools 桌面端，通过插件平台内的入口按钮进入，并复用 `/plugins/docs`。
2. 内容使用中文，覆盖完整第三方插件开发流程。
3. 提供单独的示例项目页，展示完整 Hello Plugin 项目、源码和运行预览。
4. 项目展示页采用三栏布局：文件树、只读源码、真实插件预览；源码支持复制。
5. 预览使用 PluginHost 托管的真实 sandboxed 插件，不以 mock API 代替。
6. 首次预览按普通本地插件路径注册、展示权限并由用户逐项确认；启用/批准状态保存在普通插件注册表中，后续可从插件平台管理。
7. Demo 演示 `commands.execute`、`storage.get/set`、`workspace.getCurrent` 和 `network.fetch`。
8. 网络示例调用无需密钥的公网只读 JSON API，展示成功结果和错误/离线状态。
9. 不在桌面端页面内编辑示例源码；首期只读展示完整项目源文件。

## 3. 目标

- 让插件开发者在桌面应用内发现并学习完整的插件开发流程。
- 文档中的 API、权限和安全描述以当前 SDK、PluginHost 和有效指南为依据。
- 让开发者能从文件树找到 Manifest、依赖配置、页面和 Worker 源码，并与实际运行结果对照。
- 真实预览遵循第三方插件沙箱和权限审批，不为 Demo 开放额外宿主权限。
- 开发模式和打包应用均能定位示例插件运行文件；构建产物自动生成，不提交 `dist` 或重复维护编译文件。

## 4. 非目标

- 不在桌面端引入独立 HTTP SSG 服务、VitePress 或新的运行时框架。
- 不在应用内编辑、保存或动态编译用户修改后的示例源码。
- 不把模型推理或原生窗口能力加入第三方示例。模型执行和原生运行时仍按宿主内置插件边界处理。
- 不为示例开放任意文件系统、shell、Node/Electron 或数据库访问。
- 不自动批准权限；首次授权由用户明确确认。
- 不承诺离线时公网请求可成功；必须提供明确错误状态和重试操作。

## 5. 信息架构与页面行为

### 5.1 入口

在插件平台页面的顶部工具区域加入“插件开发文档”入口，导航到 `/plugins/docs`。现有静态路由和文档页面继续作为宿主窗口内的文档中心，不增加全局侧边栏入口。

### 5.2 文档导航

保留现有顶栏、左侧文档/章节导航、搜索与右侧本页目录的布局。整理为覆盖完整流程的章节：

1. 快速开始：环境准备、CLI 模板、Hello Plugin 构建和注册。
2. 项目结构：manifest、UI、Worker、SDK、共享组件和打包产物。
3. Manifest：身份、兼容版本、运行时、入口、权限、贡献点、capabilities、依赖和 settings。
4. SDK/API：运行时上下文、UI/主题、存储、命令、能力、工作区、网络、文件、下载、Job、媒体、密钥、日志及各自权限。
5. 权限与安全：逐项审批、sandbox、sender identity、FileGrant、网络 SSRF/配额、错误码和第三方插件禁用能力。
6. 宿主贡献：页面、Widget、命令、菜单、快捷键、后台任务、知识库编辑器和 capability。
7. 调试开发：本地 DevSession、Vue/React 入口、Worker ready、日志、任务和故障定位。
8. 构建与发布：validate、build、pack、签名/catalog、版本兼容和权限变更。
9. 常见问题：manifest/entry/permission/worker/capability/network 错误。
10. 示例项目：链接到 `/plugins/docs/demo`。

优先复用 `docs/desktop/plugin-development/`、`PLUGIN_SYSTEM_CAPABILITIES.md` 与 `PLUGIN_SYSTEM_OPTIMIZATION.md` 的当前有效内容。早期 `PLUGIN_SYSTEM_ANALYSIS.md` 和 `PLUGIN_ARCHITECTURE_PLAN.md` 不可作为当前实现事实来源。内容若不完整，按源码补齐并明确标注当前不支持的能力。

### 5.3 示例项目页

增加单独路由 `/plugins/docs/demo`，沿用桌面端现有 Vue Router 和 UI token。三栏语义：

- **文件树**：展示 `examples/hello-plugin` 中所有作者维护的项目文件，例如 `guyantools.plugin.json`、`package.json`、`README.md`、`index.html`、`src/ui/main.ts`、`src/ui/App.vue` 和 `src/worker.ts`。不显示 `node_modules`、临时文件和编译 `dist`。
- **源码区**：显示所选文件的语法高亮源码（若仓库已有可复用实现则复用；否则用可读的等宽排版），提供复制按钮。只读。
- **预览区**：显示真实运行的插件 UI，以及插件返回的命令、工作区和网络 API 结果。插件宿主视图需要跟随面板尺寸更新 bounds，路由离开或组件卸载时解除挂载。

三栏在桌面可用宽度下并排呈现；较窄窗口时可切换/折叠面板，确保预览仍可操作、源码不会强制压扁到不可读宽度。

## 6. 示例插件与 API 演示

在 `examples/hello-plugin` 中扩展示例，不另建第二份实现：

- UI 启动时从 `storage` 读取问候次数。
- 按钮经 `commands.execute('guyantools.hello-plugin.greet', payload)` 调用 Worker 命令；Worker 返回问候结果。
- 写回新的问候次数到 `storage`。
- 读取并展示 `workspace.getCurrent()` 的工作区名称/标识；无当前工作区时展示空状态。
- 点击“请求公开示例数据”时经 `network.fetch()` 请求 `https://jsonplaceholder.typicode.com/todos/1`，使用 GET 与 JSON 响应类型；展示请求中、成功数据、失败/离线和重试状态。
- 更新 manifest 声明 `workspace.read` 与 `network.fetch`，不申请其他新权限。网络请求失败不能破坏命令、存储和工作区演示。

文档页说明开发者可以在正常目录中修改和构建源码；应用中的源码浏览是只读快照。

## 7. 真实运行预览与权限流程

### 7.1 资源构建

`examples/hello-plugin` 是唯一源码事实源。增加构建脚本：调用插件 CLI build/validate，将 Manifest 和运行所需构建目录复制到专用桌面资源目录 `desktop/resources/plugin-development-demo/`。该目录列入 `.gitignore`，每次 start/package/make/build-app 所需流程自动生成。生产包将此目录作为额外资源放在 `process.resourcesPath/plugin-development-demo`；开发时从 `app.getAppPath()/resources/plugin-development-demo` 或统一路径解析 helper 读取。

不要把示例注册成 `installSource.type: 'builtin'` 或 `trustLevel: 'trusted'`。它必须以 `local` 来源登记且继续使用第三方 sandboxed runtime。runtime 文件由构建输出提供，不能把仓库 `examples` 绝对路径写入安装包。

### 7.2 主进程准备 API

为 renderer 提供窄范围、类型化的 `pluginHostApi` 方法准备内置 Demo 项目路径并确保登记：

- 只定位固定的 `guyantools.hello-plugin` 资源目录，不接受任意路径参数。
- 若不存在同 ID 插件，则用现有 manifest resolver/lifecycle 注册为 local plugin，初始 `approvedPermissions` 为空。
- 若已登记且来源对应 Demo 资源则返回现有记录，不重置用户审批/启用状态。
- 若同 ID 被其他来源占用，返回明确冲突错误，不覆盖或更新第三方安装。
- 权限审批复用现有 `PluginPermissionDialog` 和 `approvePermissions`。
- 运行复用 `enablePlugin` 与 `mountPage`；关闭展示页只 unmount UI，不擅自停用插件。用户可在插件平台禁用/卸载。

### 7.3 页面状态

展示页初始化顺序：

1. 请求主进程准备固定 Demo 资源并取得插件记录。
2. 若缺少已批准权限，显示现有权限说明和审批对话框；取消时留在预览页，不挂载插件。
3. 用户确认后调用 `approvePermissions`；如果插件未启用，调用 `enablePlugin`。
4. 在预览容器尺寸稳定且大于零后调用 `mountPage(pluginId, 'main', bounds)`。
5. 使用 `ResizeObserver` 和窗口 resize 更新 `updateMountedPageBounds`；组件卸载时调用 `unmountPage` 并移除监听器。
6. 已启用并获批的用户再次进入时直接挂载；注册、授权或启动错误在面板内显示可读原因和重试入口。

所有 SDK API 仍由原 IPC context guard 按真实 runtime 身份和批准权限检查。网络 API 继续受 NetworkService 公网地址验证、响应上限、超时和并发配额限制。

## 8. 技术边界与依赖

- Renderer：Vue 3 + TypeScript + 当前 UI 组件/主题；保留 preload typed API 边界。
- Main：`PluginHost` 提供固定 Demo 准备操作；resource path 解析只在 main。
- Plugin runtime：已有 `PluginRuntimeRouter`、`WebContentsView` 与沙箱 preload。
- SDK：继续使用 `@guyantools/plugin-sdk`，新增 host API contract 时同步合同、preload、IPC handler。
- Demo build：复用 `@guyantools/plugin-cli`，不增加第三方依赖。
- Markdown HTML：继续通过现有 sanitizer 后渲染。

## 9. 验收标准

1. 从插件平台入口能进入中文文档中心，导航/搜索/目录可用。
2. 文档覆盖插件从创建到发布的主流程，并正确说明第三方插件权限与 builtin 专属能力的边界。
3. 有独立示例项目路由，完整浏览项目作者源码；源码只读且可复制。
4. Demo 页面实际挂载 PluginHost 的沙箱 `WebContentsView`，不是静态截图、iframe mock 或模拟 SDK。
5. 首次预览权限逐项展示且初始不自动批准；取消不启用插件；同意后 API 工作。
6. Demo 实际展示 Worker 命令、插件私有存储、工作区信息、真实公网只读 JSON 请求及网络错误/重试状态。
7. 已批准状态持久化；反复打开页面不会重置审批，不会重复注册/破坏已存在插件；用户可从插件平台正常管理。
8. 开发启动与发布资源构建都产生 Demo 运行资产；安装包资源路径正确，仓库不追踪生成 dist。
9. resize/unmount 时插件视图 bounds 和资源生命周期正确；窄窗口可使用文件/源码/预览面板。
10. 不新增依赖，不开放任意路径 IPC，不绕过 PluginHost 或权限审批。

## 10. 风险与应对

- **资源未打包**：构建流程显式生成并把 demo 资源列入 Forge/electron-builder extra resources；页面对资源缺失给出明确诊断。
- **插件 ID 冲突**：准备 API 校验已有来源；冲突时只显示错误，不覆盖记录。
- **首次权限状态不完整**：每次根据 `manifest.permissions - approvedPermissions` 计算待授权集，使用原审批界面。
- **宿主 WebContentsView 覆盖顺序**：复用 PluginRuntimePage 的 bounds 生命周期，确保 overlay/主视图层次按现有运行时管理。
- **公网不可用/限流**：UI 保持离线错误与可重试状态，其他 Demo 功能独立可用。
- **源码与运行构建不一致**：构建由唯一 `examples/hello-plugin` 执行；源码展示直接导入对应工作区文件，安装包的运行 asset 来自同一构建脚本。
