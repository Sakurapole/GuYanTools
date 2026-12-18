# 插件共享运行时：逐包兼容矩阵与恢复指引

2026-12-18 · 桌面端 · [规格 R02、R09、R10](../specs/2026-12-17-plugin-shared-runtime-spec.md) · [计划 T02、T16、T23](../plans/2026-12-17-plugin-shared-runtime-plan.md)

**当前标准已完成全量 JS 插件重建。** Hello Plugin、任务面板、潮汐音乐、三款知识库插件和 AI 图像工作台均已改为 pooled Worker + Remote UI，并通过当前标准的 Electron 链路。旧 HTML 包、旧编辑器数据、旧注册表、旧首页布局和旧私有状态不迁移；旧包直接拒绝，旧状态直接丢弃。

- **还有未保存内容**：先在仍可操作的原编辑器保存并另存副本，核对后再关页、停用或重启。知识库“导出原件”只取导入时的文件，**不含已保存的工作副本改动，更不含未保存内容**。
- **升级失败**：停止播放，停用问题包，保留布局和数据。只换回已校验、允许执行的同一插件共享版；没有就保持停用。音乐的成功恢复是手动重新注册共享包，不是自动回滚。

## 如何读表

**可用**指列出的操作在本轮离线 Electron 中有正向断言；**受限**指只有部分功能或宿主替代路径；**待升级**指当前入口不能执行，需作者或宿主提供兼容版。**未验证**是证据状态，既不表示失败，也不能算通过。表中 E、M、S 对应文末三组记录；“源码”只描述当前实现。注册、启用、实际执行和数据无损是四件事。

### 当前可用的共享插件

三个包均为 `runtime: worker`、`workerRuntime: pooled`，使用 `dist/worker.js` 和 Remote UI 的 `main` 页面。仅限来源为 `local`、插件 ID 和 Worker 文件 SHA-256 与[平台批准表](../../../desktop/src/main/plugin-host/execution/approved_workers.json)匹配的构建。本次只读比对了仓库及离线验证副本的三个 `dist/worker.js`，两处均匹配；不是整包签名，也不覆盖同名重编译包或市场包。

| 包与版本 | 入口、依赖与迁移目标 | 结论与恢复核对 |
| --- | --- | --- |
| [Hello Plugin](../../../examples/hello-plugin/guyantools.plugin.json) `guyantools.hello-plugin` 0.2.0 | `/plugins/guyantools.hello-plugin/main`；Vue 通过 SDK 生成远程页面，`greeting`、`stats` 是声明式卡，命令读写私有计数。 | **可用**（E）：页面帧、持有页面时拒绝休眠、释放后休眠并接受 `greet` 命令。核对 `greetingCount`、`cardCount` 和问候设置。两卡实际点击、网络请求和设置跨版本保留未验证；内嵌开发预览另见下表。 |
| [任务面板](../../../examples/remote-dashboard/guyantools.plugin.json) `guyantools.remote-dashboard` 0.1.0 | `/plugins/runtime/guyantools.remote-dashboard/main`；`panel` 为 Remote UI v1，按卡片可见或打开页面激活。实际 [worker.ts](../../../examples/remote-dashboard/src/worker.ts) 导入 [widgets/panel.ts](../../../examples/remote-dashboard/widgets/panel.ts)，不是残留的 `src/worker.html` 和依赖 `window.pluginAPI` 的 `src/widgets/panel.js`。 | **可用**（E）：页面帧及同池独立上下文。返回原工作区，核对 `storage.self`、`workspace.read` 和 `dashboard.v1:<workspaceKey>` 对应的勾选状态；本轮未验证卡片操作、跨工作区恢复。 |
| [潮汐音乐](../../../examples/music-player/guyantools.plugin.json) `guyantools.music-player` 0.1.0 | `/plugins/guyantools.music-player/main`；`player` 从 HTML 改为 Remote UI v1，页面和两卡共用 [api.media.createPlayer](../../../examples/music-player/src/playback.ts)，不由插件 DOM 创建 `Audio`。 | **可用**（E、M）：双卡、页面、播放控制与重注册恢复。**受限**（M）：未授予 `media.playback` 可见曲目但播放、音量等禁用；授权不自动播放，撤权停止输出。保留 `storage.self` 下的 `player.v1`，核对曲目、收藏、音量和两卡 ID。 |

以上 URL 是清单或[宿主默认路由](../../../desktop/src/contracts/plugin_host.ts)，不是已完成导航验收的证明。E、M 通过 `mountRemotePage` 和 SDK 帧检查页面；独立 URL 直达、刷新、底栏标签同步、焦点和主题切换仍需实测。

### 旧包、开发模式和 AI 图像

| 现有入口 | 状态及证据 | 用户动作 / 作者替代方案 |
| --- | --- | --- |
| 本地 `ui` 的 `entry.ui`、独立 HTML 页；`worker.html`、`browser` 或旧 `hybrid`，包括配有声明式或 Remote UI 卡片的旧 Worker | **待升级**。纯 UI 包可能仍可注册或启用，旧 `mountPage` 被拒；需启动 HTML Worker 的包在激活时也会被拒（S、M）。仓库 `guyantools.fixture`、`fixture.vue`、`fixture.react` 是旧结构夹具，非本轮逐包运行结果。 | 在插件平台核对来源和版本，向作者索取共享版。保留原插件 ID、页面 ID、路由、命令、设置和 KV。把 `window.pluginAPI` 改为注入的 SDK，去掉插件文档、DOM 查询和全局事件依赖；已有远程卡不代表后台已兼容。 |
| `render: custom` HTML 卡片，包括[旧音乐夹具](../../../desktop/test/plugin-platform/fixtures/music-legacy/index.cjs)的 `dist/widgets/player.html` | **待升级**（S）：旧 `mountWidget` 被拒。[占位组件](../../../desktop/src/windows/main/widgets/home/renderers/CustomPluginWidget.vue)可提示升级；不证明任意旧卡配置已转换。 | 不删除重建卡片。简单按钮/统计参考 Hello 声明式卡，复杂交互参考任务面板或音乐。保留 `widgetId`、实例 ID、所在工作区、分组、位置、尺寸和配置，升级后逐项比对。网格拖动不等于支持文件拖入。 |
| [AI 图像处理工具](../../../desktop/resources/model-plugins/image-enhancement/guyantools.plugin.json) `guyantools.image-enhancement` 0.1.0 | **待升级**（源码，运行未验证）。`ui` 的 `main` 仍用 `dist/index.html`、Vue DOM 和 `window.pluginAPI`；[工作台](../../../desktop/resources/model-plugins/image-enhancement/ui/src/App.vue)通过 `models.pickFile` 选文件、管理环境和推理任务，不是已验证的拖放表面。 | 先核对任务是否完成或已取消，保留输入、输出、模型、环境和设置；不要为修复页面删除 Python 环境。需宿主受控文件选择、预览和任务界面。内置 `guyantools.real-cugan` 注册记录的兼容处理不等于页面或数据迁移；Python 推理进程不属于 JS 池，未测推理。 |
| [CLI 开发模式](../../../packages/plugin-cli/src/commands/dev.ts)、本地预览 | **受限**（源码，联调未验证）。pooled 的 `dev` 先构建再用 Vite preview，指向清单和 `/worker.js`；旧 `/index.html`、`/worker.html` 仍属旧通道。 | 开发会话限 `127.0.0.1` 同端口和有效令牌。连接成功不等于准入，宿主仍核对磁盘 Worker。停止旧会话，保留源码，改用共享模板、构建和校验，再从获批本地包打开普通页面。不要发布 `.guyantools/plugin.dev.json`、令牌或开发 URL；未验证 HMR、打包安装和源码映射。 |

**同版本也要查入口。** 本机 `desktop/resources/plugin-development-demo` 中的 Hello 0.2.0 生成副本仍是 `hybrid` + `dist/index.html` + `dist/worker.html`，与 E 的 `examples/hello-plugin/dist` 不同。[开发演示页](../../../desktop/src/windows/main/pages/Plugins/PluginDemoProject.vue)的 `mountPreview` 也仍调用旧 `mountPage`。该预览**待升级、未实测**，不能用 E 证明可用。已有同 ID 但非演示目录的注册时，准备演示还可能报 `PLUGIN_DEVELOPMENT_DEMO_ID_CONFLICT`；不要卸载正常包来排除此提示。生成副本仅代表本机检查时的状态。

**作者自查**：[SDK 协议](../../../packages/plugin-sdk/src/widgets.ts)要求 `schemaVersion: "1.1"`、`executionApiVersion: 1`、`workerRuntime: "pooled"`，示例用 `hostVersionRange: ">=1.2.0"`。`runtime` 可为 `worker` 或 `hybrid`，但 `entry` 只能有 `worker: "dist/worker.js"`。导出 `activate(api, context, signal)`，声明或核对按需触发器、权限及取消清理。页面保留唯一 ID、标题和 `ui.contribute`，不带 HTML 入口；卡片不能混用 `custom`。禁止把 HTML 改扩展名、自选隔离级别或让主窗口直接执行插件 JS。通过清单校验不代表通过[执行准入](../../../desktop/src/main/plugin-host/execution/admission.ts)。

### 知识库：三款编辑器都不能切换为共享版默认处理器

**编辑待升级，原件救援受限。** 三份清单都声明 `ui.contribute`、`files.read`、`files.write` 和 open/edit/save/export/derive；声明不等于存在可用的编辑会话。本机 `desktop/resources/knowledge-plugins` 的三个生成包也仍是下表所列的 HTML 入口。内置编辑器页面只供知识库嵌入，不能借普通插件页面打开。S 使用真实清单作**本地注册**，并非内置安装演练。

| 包与格式 | 旧实现所需能力 | S 实测拒绝点 / 升级后必须核对 |
| --- | --- | --- |
| [文本](../../../examples/knowledge-text/guyantools.plugin.json) `guyantools.knowledge-text` 0.1.0 · `text / text-file` · 页 `editor` | `ui`，无 Worker；[Vue 文本框](../../../examples/knowledge-text/src/ui/App.vue)、UTF-8、`window.pluginAPI.knowledgeEditor`、Ctrl/Cmd+S。 | 启用成功，编辑器和普通 HTML 页挂载均 `RUNTIME_INCOMPATIBLE`，远程页 `REMOTE_SESSION_DENIED`。需受控文本编辑面；核对扩展名、中文、换行、撤销、快捷保存和重开内容。 |
| [Draw.io](../../../examples/knowledge-drawio/guyantools.plugin.json) `guyantools.knowledge-drawio` 0.2.0 · `drawio / drawio-xml` · 页 `viewer` | `ui`，无 Worker；[Vue 页](../../../examples/knowledge-drawio/src/ui/App.vue)借外部 `embed.diagrams.net` iframe、消息协议与宿主文档 API 处理 `.drawio` / `.xml`。 | 与文本相同的三处拒绝。需经审核的图表表面；核对多页图、XML 往返、撤销、导入和渲染导出。不能把外部 iframe 搬入主窗口或把图片预览当作源图。 |
| [Excalidraw](../../../examples/knowledge-excalidraw/guyantools.plugin.json) `guyantools.knowledge-excalidraw` 0.1.0 · `excalidraw / excalidraw-json` · 页 `editor` | `hybrid`，必需 `dist/worker.html`；实际入口是 [React 画布](../../../examples/knowledge-excalidraw/src/ui/ReactApp.tsx)、`@excalidraw/excalidraw`、宿主文档 API 和外部素材库回传。 | 启用及挂载编辑器均 `RUNTIME_INCOMPATIBLE`；远程页 `REMOTE_PLUGIN_INACTIVE`，未单测普通 HTML 页。需受控画布与导入；核对 `.excalidraw` / `.excalidraw.json` 的元素、状态、嵌入文件、素材库及撤销。 |

**要取回哪一份？**

1. **导入时的原件**：回到知识库的外部文档。若[嵌入页提示](../../../desktop/src/windows/main/pages/Knowledge/components/KnowledgeEmbeddedEditor.vue)中有“导出原件”，另存到新位置，核对文件名、大小和内容，有原始摘要时再比对。该[宿主路径](../../../desktop/src/windows/main/pages/Knowledge/knowledge_editor_migration.ts)校验页面、源资产关联、读取状态与字节数后触发下载，**未实测落盘**。未出现按钮、关联不符或导出失败时，不要删文档、改绑定或覆盖已有文件。
2. **最后一次保存的工作副本**：保留完整工作区备份，包括知识库数据库、源资产和旁边的 `.versions`；在安全关闭应用后一起备份。原件可能是初始版本，后续版本由数据库关联，不能按文件名猜最新版本。保留页面 ID、资产 ID、编辑器和格式信息；等待兼容编辑器或由维护者在备份副本上按版本记录、大小和哈希核对后另存。当前提示页没有“导出最新工作副本”的保证，派生文本、Markdown 摘要也不是源文件。
3. **仍未保存的改动**：脏标记不是备份。遇到关闭确认先取消，能操作时先保存或另存，不能操作时保持现场并求助。不要用重启、切换默认编辑器、强制停用或重复导入来救稿。会话已丢失时，不能承诺找回内存修改。

[宿主文档会话](../../../desktop/src/main/knowledge/editor_host.ts)和[会话注册表](../../../desktop/src/main/plugin-host/knowledge_editor_sessions.ts)保留了工作副本读取、只读限制、按 `expectedVersion` 防冲突保存、版本记录和脏状态；[知识库标签](../../../desktop/src/windows/main/pages/Knowledge/KnowledgePage.vue)处理文件拖入和关闭确认。普通 Remote UI 页没有等价的文档句柄和版本保存协议。三包均须用真实文件复测选择/拖入、只读拒写、冲突不覆盖、编辑保存后重开、撤销、快捷键、多标签切换、脏页取消关闭和两类导出，再考虑切换；本轮没有验证这些操作。

### 内置原生包：独立审批，非共享 Worker 的替代品

[内置目录](../../../desktop/resources/native-plugins/catalog.json)的四包均为 0.1.0、`trusted`、`native-ui`、协议 v1、Windows `bin/<应用名>.exe`。下表均为**源码核对，运行未验证**，不计入三个通过共享会话的包。由[内置校验器](../../../desktop/src/main/plugin-host/builtin_native_plugins.ts)核对目录、清单、入口及二进制，打包版还校验预期摘要；宿主原生运行时管理进程和窗口。缺文件或校验失败应修复可信宿主安装，不从本地注册同名可执行文件。

| 包 | 入口与边界 | 停用或修复前 |
| --- | --- | --- |
| [桌面歌词](../../../desktop/resources/native-plugins/guyantools.desktop-lyrics/guyantools.plugin.json) `guyantools.desktop-lyrics` | Slint · `lyrics`；`media.preview`、文件读取和对话框，不是音乐的 `media.playback` | 保留歌词源文件；分别检查歌词窗口和播放器状态。 |
| [图片查看器](../../../desktop/resources/native-plugins/guyantools.image-viewer/guyantools.plugin.json) `guyantools.image-viewer` | wgpu · `viewer`；文件读取和对话框 | 保留原图；查看器不是 AI 图像处理工作台。 |
| [原生截图](../../../desktop/resources/native-plugins/guyantools.screenshot-native/guyantools.plugin.json) `guyantools.screenshot-native` | Slint · `capture-overlay`；剪贴板、文件和项目读写 | 先保存截图和标注，核对输出；不是宿主菜单浮层。 |
| [文本编辑器](../../../desktop/resources/native-plugins/guyantools.text-editor/guyantools.plugin.json) `guyantools.text-editor` | GPUI · `editor`；文件读写、剪贴板和对话框 | 先另存未保存文本；不能接管知识库工作副本或版本链。 |

## 失败后按来源恢复（T23）

1. **记录并停稳。** 保存未提交内容后，记录包 ID、版本、来源、工作区、卡片配置、设置及错误码，不记录密钥值。音乐关页仍可能播放，用运行时详情的“停止播放”，再停用问题包。等声音和任务停止、会话释放再换包；不要杀共享进程。宿主[清理路径](../../../desktop/src/main/plugin-host/index.ts)负责撤销当前执行绑定、关闭端口、释放播放、会话与订阅，不要求同池其他插件退出。若清理异常，暂停升级，不重放上一次写入或播放动作。
2. **按来源选择，不混装。**
   - **本地**：保留原目录，另备完整的同 ID、同可信来源、获批共享版。在“插件平台 → 安装本地插件 → 注册插件”选择含清单和对应 `dist` 的目录，重新核对授权后启用。界面注册从空授权开始；不能照搬脚本传入的权限。旧音乐夹具与目标包可同版本，不能仅看版本号。
   - **Git / 市场**：[“回滚版本”](../../../desktop/src/windows/main/pages/Plugins/Plugins.vue)只对这两种来源展示。须有 `.previous`，市场未锁版本，且候选通过同 ID、清单、兼容、权限与实际 Worker 准入检查。[回滚逻辑](../../../desktop/src/main/plugin-host/lifecycle_manager.ts)取已批权限与候选声明的交集，成功后仍停用，不继承当前包的签名验证结论。**当前批准表只有 local**，不能把本地示例成功外推为市场或 Git 回滚可行。无合格候选时保持停用，不手动替换目录或降低验证要求。
   - **内置 / 其他来源**：等待原渠道兼容更新；不要用同 ID 本地包顶替内置编辑器、模型或原生包。没有共享版就保留数据与可见的静态提示，不启用旧 HTML 或切回旧宿主自动执行。
3. **最小授权并核对结果。** 按需重新确认新增权限，尤其是播放、文件和网络。密钥仍归原插件，不能转交给不同 ID 或未经核实的同名包。不要复制授权令牌、开发会话、媒体句柄或运行时身份。重新打开原工作区，核对页面、卡片 ID/布局、设置、KV、文档版本和播放偏好。音乐应保持暂停，确认后手动播放。任何不符都停止写入并保留两份数据。

| 现象 | 应对与证据边界 |
| --- | --- |
| “需升级插件” / `RUNTIME_INCOMPATIBLE` | 先查 HTML 入口和协议，换共享包，不反复重试。`ISOLATION_UNAVAILABLE` 也可能显示相同提示：核对来源、批准摘要和隔离后端；L2 未获准不执行。`PLUGIN_POOL_DISABLED` 是池被关闭，不走旧视图。 |
| `PLUGIN_HOST_VERSION_UNSUPPORTED`、`PLUGIN_API_VERSION_UNSUPPORTED`、`PLUGIN_UI_API_VERSION_UNSUPPORTED` | 对照[宿主兼容检查](../../../desktop/src/main/plugin-host/permission_manager.ts)：当前平台版本 1.2.0，插件/UI API 均 1.0.0，与应用发行版本分开。升级匹配的宿主或选择兼容包，不改清单绕过。旧宿主拒绝新包未实测。 |
| `PLUGIN_CATALOG_MISMATCH`、`KEY_MISMATCH`、`VERSION_LOCKED` 或升级中断 | 暂停安装，复核可信来源、提交、摘要、签名、公钥与权限变化；核实实际注册版本及备份再决定恢复。不能假定旧版已自动还原。中断、锁定、摘要不符与密钥归属均未做本轮端到端演练。 |
| “插件页面不可用”、`PLUGIN_DISABLED` 或 `PERMISSION_DENIED` | 检查是否已启用、是否有页面贡献和 `ui.contribute` 授权、是否仅供知识库嵌入。状态变更后从原入口重开。启动异常可在保存后用 `--plugin-safe-mode` 或 `--disable-plugins` 启动排查；[安全模式](../../../desktop/src/main/plugin-host/safe_mode.ts)仅本进程临时限制非内置包，不是卸载，也不保证阻止所有内置功能。正常重启前不应假设临时禁用已持久化。本轮未演练。 |

## 视图创建、持有与释放（T02 源码清单）

[PluginHost](../../../desktop/src/main/plugin-host/index.ts)配置执行策略并报告 `sharedRuntimeOnly: true`。[路由器](../../../desktop/src/main/plugin-host/runtime_router.ts)仍含历史构造代码，但 `assertLegacyTransport()` 在配置策略时抛错。下列旧路径在该宿主允许新增的专属视图数均为 **0**；保留代码不意味着可通过开发、重试或回滚启用。

| 构造点 / 持有者 | 生命周期与允许原因 |
| --- | --- |
| `runtime_router.ts`：`startWorker` / `workerViewsByPluginId` | 旧浏览器 Worker 按插件持有，`stopWorker`、销毁或宿主释放清理。当前仅 pooled 分支在拒绝检查前分流，不能用 utility 或隐藏窗口替代。 |
| `mountUiPage` / `mountedByWindowId`；`mountKnowledgeEditor` / `knowledgeMountedByWindowId` | 旧独立页按窗口卸载或替换；旧编辑器按窗口和 mount ID 持有，隐藏不等于关闭，释放时撤销文档会话并关视图。[旧素材库弹窗](../../../desktop/src/main/plugin-host/runtime_security.ts)依赖旧 Excalidraw 页的开窗许可，回传令牌一次消费或超时，不是独立可用的导入通道。 |
| [widget_runtime.ts](../../../desktop/src/main/plugin-host/widget_runtime.ts) / `slots` | 旧 HTML 卡按窗口和实例持有，关闭实例、插件清理、窗口关闭或销毁时释放。构造器在此文件，拒绝在上游 `PluginHost.mountWidget`；首页占位本身不加载 HTML。 |
| [主窗口](../../../desktop/src/main/windows/main_window.ts)、[扩展窗口登记](../../../desktop/src/main/plugin-host/extension_windows.ts)、`ensureHostOverlay` | 主窗口持有首页、路由和标签；托盘、快捷启动、通知各由宿主窗口创建者绑定扩展位置，关闭即解绑。宿主菜单浮层按主窗口复用一份 `host_overlay.html`，关闭窗口或宿主释放时销毁。均非插件专属容器。开发会话仅登记连接，不能使旧挂载越过检查。 |
| [页面与卡片会话](../../../desktop/src/main/plugin-host/remote_widget_sessions.ts)、[共享池](../../../desktop/src/main/plugin-host/pool/broker.ts)、[播放输出](../../../desktop/src/main/plugin-host/services/playback_output.ts) | 页面和卡片在宿主渲染，按会话释放。每池槽一个平台视图，[策略](../../../desktop/src/main/plugin-host/pool/policy.ts)上限 3 槽、每槽 16 上下文，空槽默认 120 秒回收；停用插件释放绑定，不必销毁槽。播放服务按需共用输出视图，最后一条轨道关闭时释放。原生窗口与模型进程另计。 |

## 本轮离线证据与剩余验收

仅复核 `desktop/.vite/shared-execution-3UmKnb/` 下三份既有日志及对应脚本，未重跑；日志为本地验证材料，不随文档提交。以下均为隔离配置下的开发构建，不是用户现有工作区、正式安装包或跨平台验收。

| 证据 / 复核入口 | 实际断言与限制 |
| --- | --- |
| **E** · `ex7.log` 136、881–888 · [shared-runtime-electron.cjs](../../../desktop/test/plugin-platform/shared-runtime-electron.cjs) | 无临时批准表。三个真实本地产物启用时执行数均为 0；同时挂载三个不同页面根，每包一个上下文和页面会话，共用一个新增池槽 WebContents。活动页拒绝休眠是预期错误。20 轮启停得到 60 个不同代次，停用后上下文、队列、会话、租约和播放归零；空槽仍复用，并非所有进程已销毁。 |
| **M** · `music7.log` 115、224、267、293、510、645–651 · [music-electron.cjs](../../../desktop/test/plugin-platform/music-electron.cjs) | 使用临时批准摘要、重建的旧包及真实共享产物。旧版拒绝后注册共享版，分开授予播放权；验证封面、定位、音量、收藏、拖动、滚动、双卡和页面共享输出。撤权停播，拒绝降回旧版后两卡 ID 仍在；重新注册共享包后为“雾林漫步”、音量 37、已收藏、未静音、暂停且进度 0。最后卸载只验证清理；非历史用户数据迁移、非 Git/市场回滚。进程带 `--mute-audio`，未验证扬声器听感。 |
| **S** · `surface7.log` 52–166 · [surface-migration-electron.cjs](../../../desktop/test/plugin-platform/surface-migration-electron.cjs) | 三份真实清单配惰性 HTML、`assetId: unused`，另用旧音乐自定义卡夹具。启动后监听 `web-contents-created`，上述拒绝期间新增 **0**，包含短暂创建。没有加载真实编辑器、打开文档、操作提示按钮、验证导出或恢复任意旧卡设置。 |

**验收结论：T02 已列清入口与依赖；T16、T23 仅部分取证。** S 只能证明拒绝路径；M 只证明该样例的本地恢复链。A03 尚缺全部入口与故障路径的窗口归属跟踪，A09 尚缺真实文档完整性、导航和跨版本恢复，A08 尚缺暂停后休眠等验证，A12 尚缺旧宿主、开发工具与发行链路实测。未补齐前不要开放旧编辑入口或宣布旧包全部兼容。


## Electron 45 复测补充（2026-12-18）

本次工作树使用仓库声明的 Electron 45.7.0（Chromium 156.0.8078.129）在独立临时 profile 重跑了共享运行时、恢复、媒体、音乐、旧表面拒绝和压力场景。之前工作树日志中的 Electron 37 结果仅作为历史对照，不替代本节证据。

- `shared-runtime-electron.cjs`：20 轮三示例启停、60 个新代次、共享宿主复用和紧急停池通过；`runtime-recovery-electron.cjs`：单插件故障、宿主替换、四次失败熔断和手动恢复通过。
- `media-playback-electron.cjs`、`music-electron.cjs`、`surface-migration-electron.cjs` 均通过；旧页面/编辑器/自定义 HTML 卡片仍明确拒绝且未创建新 WebContents。
- `runtime-pool-benchmark.cjs --ids=1,3,30,50,100 --rounds=3 --samples=7`：30 ID 使用 2 个槽、50/100 ID 使用 3 个槽；峰值上下文 48，50/100 ID 分别有 2/52 个等待，所有 100 个注册 ID 最终验证完成。结果归档于 [electron45-results.json](../benchmarks/2026-12-18-plugin-shared-runtime/electron45-results.json)。
- `runtime-migration-electron.cjs`：18 个真实注册 ID 从 2 个槽安全收缩到 1 个，迁移未延长原空闲截止时间，也未重放已确认写入。

这些结果仍不等同于发布通过：L2 未提供安全后端，知识库编辑器/AI 图像旧页面没有迁移实现，人工音频、跨平台和市场签名仍未验证。


## 最终全量链路状态（2026-12-18）

以下 7 个 JS 插件已完成当前标准化并纳入全链路测试：

- Hello Plugin
- Remote Dashboard
- 潮汐音乐
- 知识库文本
- 知识库 Drawio
- 知识库 Excalidraw
- AI 图像处理工具

全量测试覆盖清单校验、Worker 摘要、权限批准、注册、启用、Remote UI 页面、首页 Remote UI 卡片、共享槽位、命令/存储/模型服务调用、禁用、卸载、专属视图为零和上下文清理。旧 HTML 包、旧 knowledgeEditor 包和旧私有状态不迁移，安装当前版本时直接拒绝或清理。

四个 native-ui 插件继续作为独立可信原生插件验证，不进入 JS 共享进程池。


## 当前工作树复测结果（2026-12-18）

以下结果是在本工作树重新构建后执行，覆盖当前标准而非旧 HTML/WebContentsView 兼容路径。发布依赖声明 Electron 45.7.0；本轮 Electron 链路通过 `ELECTRON_OVERRIDE_DIST_PATH` 使用 Electron 45.7.0 / Chromium 156.0.8078.129 验证。当前工作区默认 node_modules 仍解析到 Electron 37.2.1，属于未重新安装依赖的本地环境差异。

### 全量插件链路

- `node desktop/test/plugin-platform/all-plugins-electron.cjs`：通过。7 个 JS 插件完成发现、构建摘要、批准、注册、启用、7 个 Remote UI 页面、8 个首页卡片、命令/能力、禁用、卸载和清理；2 个共享池宿主，专属插件视图 0。
- `node desktop/test/plugin-platform/remote-widget-electron.cjs`：通过。双卡响应式尺寸、键盘、菜单、重同步、owner 拒绝和共享池清理通过。
- `node desktop/test/plugin-platform/music-electron.cjs`：通过。音乐双卡/页面共享媒体、拖动、菜单、滚动、撤权、停用和卸载通过。
- `node desktop/test/plugin-platform/runtime-sleep-electron.cjs --idle-ms=5000`：通过。静态卡片休眠、活动租约、冷唤醒、离屏 grace 和禁用清理通过。
- `node desktop/test/plugin-platform/runtime-pool-benchmark.cjs --ids=1,3,30,50,100 --rounds=1 --samples=1 --instances=30 --batch=16`：通过。100 ID 最终全部验证，峰值 3 个池宿主、48 个活动上下文、52 个等待项。
- `node desktop/test/plugin-platform/widget-viewport-electron.cjs`：通过。旧 HTML 视图夹具已退场，入口执行当前 Remote UI viewport/pool smoke。
- `node desktop/test/plugin-platform/remote-widget-benchmark.cjs --all-visible`：通过。Electron 45 下 50 张同屏卡片实际交互，single/several 两组停用后逻辑运行时、会话和队列清零。
- `node desktop/test/plugin-platform/knowledge-drafts-electron.cjs`：通过。三款知识库插件真实页面编辑/保存、三张首页卡片恢复、禁用重开和专属视图 0。

### 旧数据策略

- 旧 JSON 插件注册表及 `.bak` 直接删除，不导入 SQLite。
- 旧 `guyantools.real-cugan` 记录和私有状态直接清理，不迁移到 `guyantools.image-enhancement`。
- 旧 managed model environment 只忽略，不自动纳入新状态。
- 旧首页 localStorage 布局只清理，不导入新的 SQLite 首页布局。
- 旧 HTML Worker、旧 `knowledgeEditors`、旧 HTML 卡片在清单解析阶段拒绝，不创建插件专属 WebContents。

### 主进程/SDK/CLI 构建

- `pnpm --dir desktop run test:plugin-platform`：75 个测试文件通过，625 个测试通过，1 个文件/3 个测试跳过。
- `pnpm --dir desktop run verify:plugin-platform`：executable 7、native-sandbox 4、pending-upgrade 0。
- `pnpm --dir desktop run build:app`：通过。
- Plugin SDK：16 个文件/243 个测试通过；Plugin CLI：6 个文件/29 个测试通过；Plugin Vite：3 个文件/8 个测试通过。

以上测试中的 `PLUGIN_RUNTIME_INCOMPATIBLE`、`OWNER_MISMATCH`、`ISOLATION_UNAVAILABLE` 和 `PLUGIN_DISABLED` 日志均来自明确的拒绝/撤权/故障注入断言，不是失败。
