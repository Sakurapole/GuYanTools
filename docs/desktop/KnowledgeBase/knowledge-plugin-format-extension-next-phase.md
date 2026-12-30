# Knowledge 插件格式扩展与 Rust 代码编辑器下一阶段设计

## 当前结论

仓库中的三个 Knowledge 示例插件已经可以作为普通 Remote UI 页面运行。

- `guyantools.knowledge-excalidraw`
- `guyantools.knowledge-drawio`
- `guyantools.knowledge-text`

三者的构建、manifest 校验和插件自身测试均已通过。它们当前保存的是 `storage.self` 私有草稿，manifest 没有声明 `contributes.knowledgeEditors`，也没有声明 `files.read`、`files.write` 或格式匹配信息。因此它们不能参与 Knowledge 的 `external_document` 格式匹配，也不能读取和保存 Knowledge 的工作资产。

这三个插件目前的定位是草稿插件。正式外部格式插件需要完成协议迁移。

## 已扩充的 Knowledge 宿主接口

Knowledge editor session 现在支持读取资产元数据。

```ts
api.knowledgeEditor?.getAssetMetadata()
```

返回内容包含：

- `assetHandle`
- `fileName`
- `mimeType`
- `extension`
- `sizeBytes`
- `hash`
- `version`

格式声明新增可选能力。

```ts
type PluginKnowledgeEditorFormatCapability =
  | 'open'
  | 'preview'
  | 'import'
  | 'export';
```

格式能力和编辑器能力都经过 manifest 校验，目标格式默认必须支持 `open`。

## 三个现有插件的迁移要求

### Excalidraw

建议声明：

- `.excalidraw`
- `.excalidraw.json`
- `application/vnd.excalidraw+json`
- `open`
- `preview`
- `import`
- `export`

编辑器级能力可以继续使用 `open`、`edit`、`save`、`export`、`derive`。

当前 JSON parser、元素编辑、SVG 预览和未知字段保留逻辑可以继续复用。保存路径需要从 `api.storage` 迁移为：

1. `knowledgeEditor.getAssetMetadata`
2. `knowledgeEditor.readWorkingAsset`
3. 本地解析和编辑
4. `knowledgeEditor.saveWorkingAsset({ expectedVersion })`
5. `knowledgeEditor.saveDerivedContent`
6. `knowledgeEditor.exportFile`

### Drawio

建议声明：

- `.drawio`
- `application/vnd.jgraph.mxfile`
- `open`
- `preview`
- `import`
- `export`

当前 XML parser、节点和连线编辑、SVG 预览可以作为纯本地格式编辑器继续使用。官方 diagrams.net embed 编辑器属于后续阶段，宿主需要把现有 plugin ID 特判收敛为声明式的 `externalOrigins` 或格式级安全策略。

### Text

建议至少拆成两个格式声明：

- `text`，覆盖 `.txt`、`.log`、`.csv`、`.json`、`.xml` 等纯文本格式
- `markdown`，覆盖 `.md`、`.markdown`

两者都可以声明 `open`、`edit`、`save`、`derive`。代码语言、编码、换行模式和大文件策略应该作为格式元数据或 editor setting，不要写死在 Knowledge renderer 中。

## 当前仍然存在的接入阻断

当前 `KnowledgeEmbeddedEditor.vue` 的 pooled editor 路径仍然显示“编辑器暂不支持共享运行时”。旧的 `mountKnowledgeEditor` 依赖 legacy `WebContentsView` transport，而当前三个插件使用 pooled Worker + Remote UI。

因此，单纯给三个 manifest 增加 `knowledgeEditors` 还不能完成迁移。下一步需要增加 pooled Knowledge editor session binding。

推荐的实现方式是：

1. Remote page mount 请求携带 `knowledgeEditor` 描述
2. Remote session 在绑定 pooled worker 时创建 sender-bound Knowledge editor session
3. `KnowledgeEditorHostApi` 通过该 session 读取和保存工作资产
4. Remote page 关闭时撤销 session
5. 同一插件的多个 Knowledge tab 使用独立 session token，不能共用一个 sender-only session

当前 `KnowledgeEditorSessionRegistry` 以 WebContents sender ID 为主键，适合 legacy editor。迁移 pooled editor 时需要增加独立 session ID，同时保留 pluginId、editorId、pageId、formatId、assetId 和 worker generation 绑定。

## Rust 高性能代码编辑器方案

### 可行性

技术上可行。仓库已经存在 `native_apps/apps/text-editor`，基于 GPUI 并可以独立编译和测试。它已经覆盖 UTF-8 文本、多文稿、撤销重做、IME、主题和 tool-window 生命周期。

当前原型不适合作为大文件代码编辑器直接发布，原因包括：

- 文本核心使用 `String`
- 单文件上限约为 8 MiB
- 没有 rope 或 piece table
- 没有 tree-sitter 语法高亮
- 没有 LSP
- 没有增量 layout

Knowledge 的默认导入上限更高，因此必须先引入文件大小能力声明和 admission 检查，避免大文件直接进入现有 String 缓冲区。

### 推荐框架

首选 GPUI。仓库已经有可运行的 GPUI text-editor、native app SDK、窗口协议、主题和 Windows tool-window 基础。

实现顺序建议如下：

1. 将 `String` 文本模型替换为 rope 或 piece table
2. 按可见区增量布局和渲染
3. 接入 tree-sitter 语法高亮
4. 增加文件大小和语言能力声明
5. 增加独立 LSP 子进程，通过 JSON-RPC 通信
6. 增加搜索、替换、多光标和大文件性能测试

Slint 更适合表单和 overlay。WGPU 只有渲染基础，输入法、selection、无障碍和文本布局需要大量自建，不适合作为第一版代码编辑器。Floem/Lapce 体系也可行，但仓库没有现成集成，接入成本高于 GPUI。

### Native Knowledge session

当前 native-ui 只能创建独立 tool-window、desktop-widget 或 overlay，不能作为 Electron `WebContentsView` 子视图嵌入 Knowledge 面板。

第一阶段建议采用独立 GPUI tool-window。Knowledge 页面负责：

- 创建 native Knowledge session
- 传递 session token、editorId、formatId、fileName、mimeType、readOnly 和 currentVersion
- 显示“已在独立编辑器打开”状态
- 接收 dirty、saved、conflict、closed 事件

Native runtime 建议使用以下通道：

- `runtime.knowledge-editor.open`
- `runtime.knowledge-editor.get-context`
- `runtime.knowledge-editor.read-range`
- `runtime.knowledge-editor.begin-save`
- `runtime.knowledge-editor.write-chunk`
- `runtime.knowledge-editor.finalize-save`
- `runtime.knowledge-editor.export-file`
- `runtime.knowledge-editor.set-dirty`
- `runtime.knowledge-editor.close`

控制消息上限约为 1 MiB。Knowledge 文件不能沿用整个 bytesBase64 一次性传输，必须使用 opaque grant 和分块读写。建议单块不超过 256 KiB，保存流程携带 `expectedVersion`、hash 和最终 size。

Native editor 不能接收绝对路径。宿主维护 `pluginId`、runtime generation、sessionId、windowId、assetHandle 和 version 的绑定。插件停用、窗口关闭、runtime 崩溃或版本冲突时撤销 session。

## 下一阶段验收标准

### Web Knowledge editor

- 三个插件 manifest 声明 `knowledgeEditors`
- Knowledge 页面能按扩展名、MIME 和可选 signature 匹配插件
- Remote UI editor 能获得独立 Knowledge session
- 打开、编辑、保存、派生内容、导出和 dirty 状态均通过 `KnowledgeEditorHostApi`
- 原始资产保持不变，工作资产保存生成版本并校验 expectedVersion
- 插件禁用或崩溃后原始资产仍可预览和导出

### Rust code editor

- GPUI text-editor 独立构建并安装
- native Knowledge session 可以打开、分块读取、保存和关闭
- 10 MiB、50 MiB、100 MiB fixture 测试首屏、滚动和保存时间
- 版本冲突不会覆盖最新工作资产
- native runtime 退出、窗口关闭和插件停用都会撤销 session
- 不向 native runtime 发送绝对路径、数据库路径或原始 IPC handle
