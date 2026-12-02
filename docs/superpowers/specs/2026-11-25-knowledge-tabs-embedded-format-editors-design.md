# 知识库多 Tab 与内嵌格式编辑器设计

> 日期：2026-11-25
> 状态：已确认并实施（2026-11-25）
> 范围：知识库页面多 Tab，以及在知识库内容区内嵌 Excalidraw / Drawio 插件

## 1. 背景

知识库当前由单一 `selectedNode` 驱动内容区，同一时间只能查看一个页面。Excalidraw 与 Drawio 则通过插件路由打开，离开知识库内容区，并使用独立的底部导航页签。用户需要在知识库内并行打开多个页面，且格式编辑器应作为对应知识页的内容视图，而不是另一个应用页面。

插件 UI 必须继续运行在 sandboxed `WebContentsView` 中。不能为获得内嵌效果而把第三方插件改成主 renderer iframe、共享 DOM 或直接访问知识库数据库。

## 2. 目标

1. 知识库内容区支持同时打开多个知识页面 Tab。
2. 左侧资料树选择已打开页面时切换 Tab；选择未打开页面时创建并激活 Tab。
3. Tab 提供明确的关闭按钮；关闭当前 Tab 后激活相邻 Tab；关闭最后一个 Tab 后显示知识库空状态。
4. Markdown、块页面、无限画布和外部文档共用同一 Tab 管理与关闭行为。
5. Excalidraw 与 Drawio 插件视图嵌入知识库内容区域，不导航到 `/plugins/runtime/...`，也不打开独立底部插件 Tab。
6. 切换外部格式 Tab 时保留其 WebContentsView、编辑场景和未保存状态；关闭 Tab、关闭窗口或禁用插件时释放视图并撤销对应编辑会话。
7. Excalidraw 保存、版本冲突和 Drawio 只读拒写继续由现有 KnowledgeEditorHostApi 会话边界强制执行。

## 3. 非目标与明确假设

- Tab 状态仅在当前应用窗口运行期间有效；本期不持久化或重启恢复打开的 Tab。
- 本期不增加 Tab 拖拽排序、分组、拆分视图、批量关闭或跨窗口移动。
- 不改变 Markdown、块页面或画布的数据库模型和自动保存语义。
- 不改变 Drawio 的只读能力，不把格式解析逻辑移入 KnowledgePage。
- 现有插件独立路由仍可保留给插件管理/调试入口使用；从知识库打开格式编辑器时不经过该路由。
- 关闭有未保存修改的外部编辑器 Tab 时必须先确认；取消关闭时保留 Tab 和插件视图。

## 4. 方案比较

### 方案 A：每个外部格式 Tab 创建独立 sandboxed WebContentsView（推荐）

每个外部知识 Tab 使用一个独立挂载 ID、WebContentsView 和知识编辑会话。知识页 renderer 管理 Tab 顺序与激活 ID；宿主依据挂载 ID 隐藏非活动视图，并对活动视图同步内容区边界。关闭时显式销毁对应视图和会话。

优点：保留现有插件 sandbox、SDK、sender 绑定及组件状态；多个编辑器可以并存。代价：RuntimeRouter 从“每个窗口一条 mounted view”扩展成“每个窗口多条受管 view”，需要重点测试卸载、bounds 和插件禁用清理。

### 方案 B：把插件 UI 打包为主 renderer 组件并直接渲染

优点：无需新增多 WebContentsView 生命周期管理。缺点：第三方插件与主 renderer 的安全边界、依赖隔离和权限会退化，无法复用当前 sender-bound 知识编辑会话模型，不采用。

### 方案 C：继续通过插件路由打开，只把底部路由 Tab 视觉上合并到知识库

优点：主机改动较少。缺点：知识库页面 Tab 与底部路由仍是两套导航状态，编辑器不能与 Markdown/块/画布页面在同一内容区域切换，不符合需求，不采用。

## 5. 组件职责与接口方向

### 5.1 KnowledgePage

- 新增 `openTabs` 和 `activeTabId` 状态；Tab 以页面 ID 为稳定键，同一知识页重复选择只激活已有 Tab。
- 从左侧树选择节点时调用统一 `openKnowledgeTab(nodeId)`；保留 `selectedNode` 作为活动 Tab 的兼容投影，或逐步改由活动 Tab 计算得到。
- 内容区分成 Tab 栏和活动内容面板。普通页面渲染现有编辑组件；外部文档在当前活动 Tab 下创建嵌入式插件视图宿主。
- 关闭 Tab 前检查 Markdown/块/画布的现有脏状态及外部编辑器的 dirty 状态；需要确认时由知识页发起确认 UI。
- 打开 Excalidraw/Drawio 时创建或复用页面 Tab，并通过新的知识编辑器挂载 API 建立插件视图，不再调用 `router.push('/plugins/runtime/...')`。

### 5.2 KnowledgeEmbeddedEditor

新增轻量 Vue 组件，提供稳定的 DOM 内容边界、插件/编辑器/格式/页面/资产参数和挂载 ID；负责 ResizeObserver、活动状态、挂载与卸载调用。它不解析或渲染 Excalidraw/Drawio 格式。

### 5.3 PluginHostApi 与 preload

新增知识编辑器视图生命周期契约，至少支持：

- `mountKnowledgeEditor(input)`：按插件、知识编辑器贡献、格式 ID、知识页 ID、资产 ID 和目标边界创建视图及 sender-bound session。
- `updateKnowledgeEditorView(mountId, bounds, visible)`：切换活动状态并同步边界。
- `unmountKnowledgeEditor(mountId)`：销毁指定视图、撤销 session 和 renderer/runtime 注册。
- 脏状态查询/事件：供知识页关闭 Tab 前确认；不能由插件伪造 mountId 访问其他会话。

Main 必须重新校验插件启用状态、页面与格式贡献、保存能力与已批准权限，并调用现有 `createKnowledgeEditorSession`。Renderer 不得传存储路径或自行声明 capability。

### 5.4 PluginRuntimeRouter

- 将单一 `mountedByWindowId` 扩展为按窗口和 mountId 索引的多视图注册表；已有独立插件页面挂载保持兼容。
- 视图均添加到对应主窗口的 contentView 中，bounds 限定于知识内容区；非活动视图隐藏但保留 WebContents 状态。
- 统一处理 `destroyed`、插件禁用/卸载、主窗口关闭、知识 Tab 关闭时的 session 撤销、事件监听、命令/Capability 清理。
- 对 mountId 做宿主生成或校验，并将 mountId 与具体 webContents、pluginId、pageId、assetId 绑定。

## 6. 数据流

1. 用户在资料树选择页面。
2. KnowledgePage 查找已打开 Tab；存在则激活，否则加载知识页数据并创建 Tab。
3. 若为普通页面，KnowledgePage 显示现有页面编辑器。
4. 若外部格式已有匹配编辑器，KnowledgePage 创建 `KnowledgeEmbeddedEditor` 并请求宿主挂载。
5. PluginHost 校验插件贡献、批准权限和目标知识页/资产后，创建 sandboxed WebContentsView 及 sender-bound KnowledgeEditorSession。
6. 宿主将活动视图 bounds 限定在知识库内容区；其他插件 Tab 对应视图保持隐藏。
7. 关闭 Tab 时先处理 dirty 确认；确认关闭后卸载具体 mountId 并撤销 session，再切换相邻 Tab。

## 7. 错误与生命周期

- 编辑器插件未安装、已禁用或格式不匹配：保留 `external_document` Tab，显示原文件入口和清晰状态，不创建无权限视图。
- 编辑器初始化失败：错误显示在该知识 Tab 的内容区，允许关闭 Tab、打开原文件或重试挂载。
- 保存版本冲突：沿用现有 `KNOWLEDGE_EDITOR_VERSION_CONFLICT`，不自动覆盖版本；Tab 继续保持 dirty。
- dirty Tab 关闭被取消：视图保持挂载、可见状态正确，dirty 状态不清除。
- Tab 关闭成功：销毁指定 WebContentsView，撤销 sender session，并移除所有与 mountId 关联的生命周期登记。
- 插件禁用/卸载：关闭其全部外部知识编辑 Tab 或显示失效占位页；所有绑定会话必须撤销。
- 主窗口关闭：释放该窗口所有外部编辑器视图和会话。

## 8. 验收标准

1. 可同时打开至少 4 个知识页面，涵盖 Markdown、块页面、无限画布和外部格式。
2. 左侧树重复选中已开页面不会产生重复 Tab；活动 Tab 标识和内容一致。
3. 每个 Tab 都有可访问名称明确的关闭按钮；关闭非活动/活动 Tab 后状态符合相邻激活规则。
4. 关闭 dirty Excalidraw Tab 时可取消；确认关闭后其 WebContentsView 与 session 均销毁。
5. 知识库内容区打开 Excalidraw 和 Drawio 时 URL 仍是知识库路由，底部导航不会新增插件运行时 Tab。
6. 在 Excalidraw 与其他知识 Tab 间切换后，画布场景和未保存状态保留；保存后版本递增。
7. Drawio 在知识库内容区显示只读图表；宿主拒绝其保存调用。
8. 关闭 Tab、禁用插件、关闭窗口后分别验证视图和 session 清理，无跨 Tab 页面/资产访问。
9. 普通 Markdown、块和无限画布的保存、快捷键、恢复草稿行为无回归。

## 9. 测试策略

- 单元测试：知识 Tab reducer/composable（去重、激活、关闭邻接、dirty 关闭决策）。
- RuntimeRouter 测试：同一窗口多 mountId、同插件多页面、bounds/visible 更新、单个卸载不影响其他视图、插件清理和窗口清理。
- Session 测试：不同 sender/mountId 隔离；卸载/插件禁用后调用被拒；只读保存仍拒绝。
- Vue 组件测试：Tab 栏语义、关闭按钮、外部格式挂载/隐藏/卸载和错误占位。
- Electron/CDP smoke：同时创建 Markdown 与两种格式 Tab，切换、编辑、dirty 关闭确认、保存、只读拒写和生命周期销毁。
- 最终运行 desktop typecheck、相关 Vitest、renderer build、plugin-host suite 和 `git diff --check`。
