# Knowledge 内嵌 pooled 编辑器设计

> 日期：2026-12-25
> 状态：第一阶段已实现，Rust tree-sitter/LSP 和 GPUI child surface 仍为后续阶段
> 范围：Knowledge tab 内嵌格式编辑器、pooled Worker session、Remote UI surface、Rust 编辑器核心

## 1. 目标

知识库格式编辑器必须留在现有 Knowledge 页面和 tab 内。打开格式编辑器时，URL 继续保持 `/knowledge`，编辑器占用当前 Knowledge tab 的编辑区域。

本设计覆盖：

1. pooled Worker + Remote UI 格式编辑器在 Knowledge tab 内嵌运行。
2. Knowledge editor session 与 pooled worker 的多 tab 隔离。
3. Excalidraw、Drawio、Text 三个现有草稿插件迁移为正式 Knowledge external format editor。
4. Rust 高性能代码编辑器的内嵌路线。
5. dirty、版本冲突、关闭和 runtime 销毁生命周期。

独立 tool-window 不属于产品编辑路径。它可以保留为调试和故障排查手段。

## 2. 当前阻断

当前 `KnowledgeEmbeddedEditor.vue` 只把 legacy transport 视为可挂载路径。pooled editor 会进入不可用提示。

当前 `runtimeRouter.mountKnowledgeEditor()` 依赖 `assertLegacyTransport()`，在 pooled execution policy 下无法运行。

当前 `KnowledgeEditorSessionRegistry` 以 sender WebContents ID 为主键。一个 pooled Worker 可以服务多个 Knowledge tab，sender ID 无法区分不同文档。

当前三个 Knowledge 插件只有 `contributes.pages` 和 home widgets。它们使用 `storage.self` 保存草稿，没有 `contributes.knowledgeEditors`、格式声明或 `files.read/files.write`。

## 3. 目标架构

```text
KnowledgePage
  -> KnowledgeTab
  -> KnowledgeEmbeddedEditor
  -> RemotePluginSurface
  -> plugin-host:remote-ui:page
  -> RemoteWidgetSessions page session
  -> pooled worker
  -> KnowledgeEditorBinding
  -> KnowledgeEditorHostApi
  -> versioned knowledge asset
```

Knowledge renderer 负责 tab、bounds、visible、dirty 和 close confirmation。

Remote UI 插件负责格式交互、解析、序列化和派生内容。

Plugin host 负责 session、权限、版本、资产读写和生命周期。

格式插件不能访问数据库、绝对文件路径、宿主 IPC 或 Knowledge storage root。

## 4. 两层 session 模型

### 4.1 Remote page session

由 `RemoteWidgetSessions.mountPage()` 创建，负责 Remote UI 帧、输入、visibility 和 worker binding。

字段包括：

- `remoteSessionId`
- `pluginId`
- `pageId`
- `workerRuntimeId`
- `hostId`
- `workspaceKey`
- `visible`
- `interactive`

### 4.2 Knowledge editor binding

由 Knowledge host manager 创建，负责文档身份和保存权限。

```ts
interface KnowledgeEditorBinding {
  editorSessionToken: string;
  pluginId: string;
  editorId: string;
  formatId: string;
  pageId: string;
  assetId: string;
  workspaceKey: string;
  remoteSessionId?: string;
  workerRuntimeId?: number;
  readOnly: boolean;
  currentVersion: number;
  state: 'clean' | 'dirty' | 'saving' | 'conflict' | 'closing' | 'closed';
  capabilities: string[];
}
```

`editorSessionToken` 是插件使用的 opaque token。插件不能自行构造或修改 token。

所有 editor API 都通过 token 查询 binding。共享 worker 中不得维护隐式的 active document。

## 5. SDK API

保留普通 editor page 的 `knowledgeEditor` namespace，同时为 pooled 多 tab增加明确的 scoped API。

```ts
const editor = api.knowledgeEditor.forSession(editorSessionToken);

await editor.getDocumentContext();
await editor.getAssetMetadata();
await editor.readWorkingAsset();
await editor.saveWorkingAsset({
  bytesBase64,
  expectedVersion,
});
await editor.saveDerivedContent({
  contentText,
  contentMarkdown,
  expectedVersion,
});
await editor.exportFile({ bytesBase64, fileName, mimeType });
await editor.setDirty(true);
await editor.setReady({ canEdit: true, canSave: true });
```

每次 IPC 调用都包含 `editorSessionToken`。宿主额外校验：

- token 所属 pluginId
- token 所属 workerRuntimeId
- token 所属 remoteSessionId
- 当前 workspace
- 插件 enabled 状态
- editor 和 format contribution
- page 与 asset 的关系
- 当前版本和权限

legacy WebContentsView editor 可以继续通过 sender 适配层调用，pooled editor 必须使用 token。

## 6. Remote page mount

`PluginHostApi.mountRemotePage()` 增加 Knowledge editor 元数据。

```ts
interface KnowledgeRemotePageMount {
  pluginId: string;
  pageId: string;
  pageTarget?: string;
  width: number;
  height: number;
  knowledgeEditor?: {
    knowledgePageId: string;
    assetId: string;
    editorId: string;
    formatId: string;
    editorSessionToken: string;
  };
}
```

`RemoteWidgetSessions` 在发送 mount frame 前调用 Knowledge binding callback。

绑定成功后，mount message 可以携带：

- editorSessionToken
- formatId
- fileName
- mimeType
- readOnly
- currentVersion
- capabilities

mount 失败时必须按逆序清理：

1. revoke editor token
2. close remote page session
3. release asset lease
4. 回退到原始文件预览

## 7. Knowledge renderer 改造

### 7.1 `KnowledgeEmbeddedEditor.vue`

增加两种 surface：

- `legacy-webview`，保留旧 ui/hybrid 编辑器兼容路径
- `pooled-remote`，用于当前三个插件和后续 Web 格式插件

pooled surface 复用 `RemotePluginPage` 的：

- shadow root
- remoteWidgetSession
- resize observer
- visibility observer
- focus and overlay state
- remote frame transport

Knowledge tab 不跳转到 `/plugins/runtime/...`。

### 7.2 tab 生命周期

- tab inactive 时发送 `visible=false`
- tab reactivated 时发送 `visible=true`
- tab close 先走 `requestClose`
- dirty 或 saving 状态要求用户确认
- 用户确认后才 `forceClose`
- worker crash、plugin disable、workspace switch 直接 force close

### 7.3 dirty 状态

editor state 使用状态机：

```text
clean -> dirty -> saving -> clean
                    \\-> conflict
dirty -> closing -> closed
```

Knowledge tab 不通过输入事件猜测 dirty。插件必须调用 `setDirty`。

## 8. 版本冲突

所有保存都使用 optimistic CAS。

```ts
saveWorkingAsset({
  bytesBase64,
  expectedVersion,
  expectedHash,
});
```

宿主按 assetId 串行处理保存：

1. 读取最新 version 和 hash
2. 比较 expectedVersion 和 expectedHash
3. 不匹配时返回 `KNOWLEDGE_EDITOR_VERSION_CONFLICT`
4. 匹配时写临时文件并校验 hash
5. 原子提交工作资产和不可变版本记录
6. 更新当前版本指针
7. 发布 `knowledge.updated`

冲突不能静默覆盖。UI 提供 reload latest、export current、discard 三个明确动作。

## 9. 三个插件迁移

### Excalidraw

声明 `.excalidraw`、`.excalidraw.json` 和 `application/vnd.excalidraw+json`。

编辑器能力为 `open/edit/save/export/derive`。

当前 parser、SVG preview、元素编辑和未知字段保留逻辑继续复用。`api.storage` 中的文档内容迁移到 `api.knowledgeEditor.forSession(token)`。

### Drawio

声明 `.drawio` 和 `application/vnd.jgraph.mxfile`。

第一阶段保留本地 XML parser 和 SVG preview。官方 diagrams.net embed 作为后续格式 surface，安全域名由 manifest 声明并经过宿主 allowlist。

### Text

至少拆分 `text` 和 `markdown` 两个 format。

文本和 Markdown 通过 `readWorkingAsset` 获取 UTF-8 bytes，通过 `saveWorkingAsset` 保存，通过 `saveDerivedContent` 更新搜索快照。

## 10. Rust 代码编辑器内嵌方案

### 10.1 第一阶段采用 Rust nativeCore

视觉 surface 继续使用 Knowledge 内嵌的 WebContentsView 或 Remote UI。Rust 负责高性能编辑核心。

```text
KnowledgeEmbeddedEditor
  -> Remote UI / WebContentsView
  -> Rust nativeCore
      -> rope or piece table
      -> tree-sitter
      -> formatter
      -> search index
      -> LSP child process
```

nativeCore 方法建议：

- `document.open`
- `document.read-range`
- `document.apply-edit`
- `document.undo`
- `document.redo`
- `document.search`
- `document.format`
- `document.diagnostics`
- `document.close`

Knowledge 文件不能通过整段 Base64 发送。nativeCore 使用 opaque asset handle 和分块读写，单块建议不超过 256 KiB。

### 10.2 GPUI 原生视觉 surface 作为后续平台能力

如果后续要求编辑器视觉也必须由 GPUI 绘制，采用 Windows-only native child surface 原型。

该路径仍然嵌入 Knowledge tab，但需要：

- Electron main HWND
- native child HWND
- GPUI/winit parent window 支持
- SetWindowPos 和 DPI 坐标转换
- focus、IME 和键盘转发
- native airspace 管理
- renderer bounds 和 visibility 同步
- runtime crash 和 session revoke

它不能直接复用当前 top-level tool-window。macOS/Linux 暂不提供同等 surface，继续使用 WebContentsView + Rust nativeCore。

## 11. 生命周期清理

以下路径必须 revoke editor token：

- tab confirmed close
- plugin disabled
- plugin uninstalled
- workspace changed
- remote session closed
- worker reload
- worker crash
- main window destroyed
- app shutdown

`RemoteWidgetSessions` 增加 `onClosed(remoteSessionId, reason)` 回调，Knowledge manager 通过它撤销对应 binding。

第一阶段实现了 pooled session 的状态机和宿主关闭握手。Knowledge tab 关闭前先查询 `clean|dirty|saving|conflict` 状态，用户确认后才允许 force close。工作资产和派生内容都可携带 `expectedVersion`，保存按 asset 串行化，版本不匹配返回结构化 `VERSION_CONFLICT`，不会覆盖最新版本。SDK 同时提供无窗口的 `createNativeDocumentCoreApi()` facade，供 Rust nativeCore 暴露 `document.*` 文档操作。

## 12. 验收标准

### Web editor

- Knowledge URL 始终保持 `/knowledge`
- 三个 format editor 在 Knowledge tab 内渲染
- 不出现独立 `/plugins/runtime/...` 编辑器页
- 同一个插件的切换和 close 不污染其他文档
- dirty、saving、conflict、close confirm 行为一致
- 保存会产生新版本和 `knowledge.updated`
- 禁用插件后原始资产仍可预览和导出

### Rust editor

- GPUI 核心通过 nativeCore 嵌在 Knowledge surface 中
- 大文件使用 range/chunk API
- rope、tree-sitter 和 LSP 不进入 Electron renderer bundle
- 10 MiB、50 MiB、100 MiB fixture 完成首屏、滚动和保存性能测试
- version conflict 不会覆盖最新工作资产
- runtime exit 和 tab close 都撤销 native session
