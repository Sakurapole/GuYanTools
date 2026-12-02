# 知识库外部格式编辑器插件设计

> 日期：2026-11-24
> 状态：已确认，进入实施
> 范围：知识库外部格式插件、Excalidraw 首期编辑器、Drawio 后续编辑器

## 1. 背景

知识库目前可以保存原始附件并为部分文件生成抽取文本，但 `external_document` 页面主要承担元数据、预览和搜索，不提供原格式编辑能力。知识库自身的 Markdown、块页面和无限画布也不应继续增加 Excalidraw、Drawio 等格式专用分支。

插件系统已经提供以下基础能力：

- sandboxed 插件 UI 和页面注册；
- sandboxed Worker；
- `FileGrant` 受控文件读取/写入；
- 插件私有存储、任务、日志和权限检查；
- 插件生命周期、启用/禁用和运行时页面挂载。

本设计新增“知识库外部格式编辑器”贡献协议，让格式解析、编辑器交互、原生格式序列化和导出都属于插件，知识库只负责统一容器、资产版本、索引派生内容和页面生命周期。

## 2. 目标

### 2.1 首期目标

1. 插件可以声明一个或多个知识库外部格式编辑器。
2. 知识库能够根据文件扩展名、MIME 类型和格式签名匹配编辑器插件。
3. Excalidraw 插件完成：
   - 打开 `.excalidraw` / `.excalidraw.json`；
   - 原生元素编辑；
   - 保存原生 JSON；
   - 导出 PNG/SVG；
   - 生成可搜索的纯文本和 Markdown 摘要。
4. 知识库保留原始资产和每次成功保存的工作版本。
5. 插件卸载、禁用、崩溃或格式解析失败时，原始文件仍可访问，页面不丢失。
6. Drawio 插件先完成协议注册、格式匹配和只读打开，完整编辑在后续阶段实现。

### 2.2 非目标

- 不把 Excalidraw 或 Drawio 的格式逻辑放入 `KnowledgePage.vue`、`knowledge_store.ts` 或 Rust Core。
- 不让插件直接访问 SQLite、Electron、Node、知识库数据库路径或宿主 IPC。
- 不覆盖原始资产；编辑保存必须生成新的工作版本或原子替换工作副本。
- 不首期实现多人协作、实时冲突合并或云端同步。
- 不首期把外部格式无损转换成知识库块页面或无限画布页面；只提供摘要和后续转换扩展点。

## 3. 现有系统边界

### 3.1 插件系统

当前插件通过 `manifest.contributes.pages` 注册独立页面，宿主使用 `PluginRuntimePage` 和 `WebContentsView` 挂载插件 UI。插件以 sandboxed 模式运行，FileGrant 服务根据插件身份、权限、根目录、访问模式、有效期和大小限制检查文件操作。

### 3.2 知识库系统

当前知识库页面类型包含 `markdown`、`block`、`canvas` 和 `external_document`。`knowledge_pages` 保存 `content_markdown`、`content_json`、`content_text`、`properties_json` 和 `source_asset_id`；`knowledge_assets` 保存原始文件、存储路径、摘要文本、预览路径和索引状态。

外部编辑器页面继续使用现有 `external_document` 页面类型，新增元数据协议，不新增第二套页面类型。

## 4. 总体架构

```text
KnowledgePage
  -> knowledge editor resolver
  -> PluginRuntimePage
  -> sandboxed external editor plugin UI
  -> KnowledgeEditorHostApi
  -> main/plugin-host + knowledge service
  -> versioned knowledge assets
  -> search/index jobs
```

职责划分：

| 层 | 职责 |
|---|---|
| 知识库 renderer | 选择页面、展示打开状态、编辑器缺失状态、保存/脏状态和返回入口 |
| PluginRuntimePage | 挂载插件 UI、同步 bounds、处理插件页面生命周期 |
| 插件 UI | 编辑格式对象、展示工具栏、产生用户编辑和导出请求 |
| 插件 Worker | 解析、校验、序列化、格式签名识别、摘要派生 |
| KnowledgeEditorHostApi | 向插件提供当前文档上下文、受控读写和保存事务 |
| Main/Plugin Host | 校验插件身份和权限，创建 FileGrant，转发协议调用 |
| Knowledge Service/Core | 页面、资产、版本、索引任务和事务持久化 |

原则：宿主只理解“文件版本”和“编辑器协议”，不理解 Excalidraw 元素或 Drawio XML 节点。

## 5. Manifest 扩展

### 5.1 类型

在 `PluginContributes` 新增 `knowledgeEditors`：

```ts
export interface KnowledgeEditorFormatContribution {
  id: string;
  displayName: string;
  extensions: string[];
  mimeTypes?: string[];
  signatures?: string[];
}

export interface KnowledgeEditorContribution {
  id: string;
  title: string;
  description?: string;
  pageId: string;
  workerRequired: boolean;
  formats: KnowledgeEditorFormatContribution[];
  capabilities: Array<'open' | 'edit' | 'save' | 'export' | 'derive'>;
}
```

`id` 必须在插件内部唯一；格式 `id` 必须在编辑器内部唯一。`pageId` 必须引用同一插件的 `contributes.pages` 页面，避免宿主为编辑器引入另一套路由系统。

### 5.2 Manifest 示例

```json
{
  "permissions": [
    "ui.contribute",
    "files.read",
    "files.write",
    "observability.logs"
  ],
  "entry": {
    "ui": "dist/index.html",
    "worker": "dist/worker.html"
  },
  "contributes": {
    "pages": [
      {
        "id": "knowledge-editor",
        "title": "Excalidraw 编辑器",
        "routePath": "/knowledge-editor"
      }
    ],
    "knowledgeEditors": [
      {
        "id": "excalidraw",
        "title": "Excalidraw",
        "pageId": "knowledge-editor",
        "workerRequired": true,
        "formats": [
          {
            "id": "excalidraw-json",
            "displayName": "Excalidraw JSON",
            "extensions": [".excalidraw", ".excalidraw.json"],
            "mimeTypes": ["application/json", "application/vnd.excalidraw+json"]
          }
        ],
        "capabilities": ["open", "edit", "save", "export", "derive"]
      }
    ]
  }
}
```

### 5.3 Manifest 校验

宿主和插件构建工具都必须校验：

- `knowledgeEditors` 必须是数组；
- 编辑器和格式 ID 不重复，且只包含小写字母、数字、点和连字符；
- 扩展名必须以 `.` 开头并归一化为小写；
- MIME 类型必须是非空字符串；
- `pageId` 必须对应同插件声明的 page；
- `workerRequired=true` 时必须存在 Worker entry；
- `edit` 或 `save` 能力必须同时声明 `files.read` 与 `files.write`；
- 生产插件仍必须是 sandboxed，禁止绝对路径、开发 URL、session token 和 `node_modules`。

## 6. 页面数据模型

### 6.1 页面元数据

`knowledge_pages.properties_json` 保存以下版本化对象：

```ts
export interface KnowledgeExternalEditorProperties {
  schema: 'guyantools.external-editor-page';
  version: 1;
  pluginId: string;
  editorId: string;
  formatId: string;
  originalAssetId: string;
  workingAssetId: string;
  currentVersionId?: string;
  originalFileName: string;
  mimeType: string;
  pluginSchemaVersion?: string;
  derivedText?: string;
  derivedMarkdown?: string;
  lastSaveError?: string;
  updatedAt: string;
}
```

`content_text` 使用 `derivedText`，`content_markdown` 使用 `derivedMarkdown`。两者都是派生快照，不是外部格式的 canonical 内容。

### 6.2 资产关系

首期继续使用 `knowledge_assets` 保存文件内容，不让插件直接操作任意用户路径：

```text
external_document page
  -> originalAssetId   永不修改的首次导入文件
  -> workingAssetId    当前可编辑工作副本
  -> version records   每次成功保存的不可变版本
```

首期必须新增 `knowledge_asset_versions` 表。工作资产的当前内容可缓存于 `knowledge_assets`，但每次保存必须先创建不可变版本记录；不得仅靠 `properties_json` 中的版本号模拟可恢复历史。

```sql
CREATE TABLE knowledge_asset_versions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  hash TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  metadata_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (asset_id) REFERENCES knowledge_assets(id) ON DELETE CASCADE,
  UNIQUE (asset_id, version),
  UNIQUE (asset_id, hash)
);
```

版本表中的存储对象在资产删除前不可变。版本号由宿主在事务内单调递增；并发保存使用 `expectedVersion` 比较，冲突时拒绝写入并返回当前版本。写入顺序为：写临时对象、校验大小与 hash、原子提交对象、在数据库事务中写版本记录并更新当前版本指针；任何失败都清理未引用临时对象且保持旧指针可用。崩溃遗留的对象由启动期一致性扫描回收。

## 7. 编辑器协议

### 7.1 Host API

`PluginRuntimeApi` 新增可选 `knowledgeEditor` namespace，只有知识库通过宿主 `PluginRuntimePage` 启动的编辑器会话可用。API 的 IPC sender 必须先通过现有插件 WebContents 身份校验，再由宿主创建的 sender-session 绑定表解析 `pluginId`、`editorId`、`pageId` 和授权的 `workingAssetId`。这些身份不得由插件调用参数提供或覆盖；普通插件页调用该 namespace 必须被拒绝。

会话上下文由主进程在创建编辑器视图时绑定到具体 WebContents，并在视图销毁、插件禁用、页面切换或 renderer 崩溃时撤销。插件 URL、query、hash 和可伪造的 renderer route state 不作为授权来源。插件得到不透明的 `pageHandle` 和 `assetHandle`，不能获得存储路径或列举资产。

插件 UI 通过 SDK 获得页面级编辑器上下文：

```ts
export interface KnowledgeEditorHostApi {
  getDocumentContext(): Promise<{
    pageId: string;
    pluginId: string;
    editorId: string;
    formatId: string;
    fileName: string;
    mimeType: string;
    readOnly: boolean;
    currentVersion: number;
  }>;

  readWorkingAsset(): Promise<{
    bytesBase64: string;
    fileName: string;
    mimeType: string;
    version: number;
  }>;

  saveWorkingAsset(input: {
    bytesBase64: string;
    fileName?: string;
    mimeType?: string;
    expectedVersion: number;
  }): Promise<{
    assetId: string;
    version: number;
    hash: string;
  }>;

  saveDerivedContent(input: {
    contentText: string;
    contentMarkdown?: string;
    pluginSchemaVersion?: string;
  }): Promise<void>;

  exportFile(input: {
    bytesBase64: string;
    fileName: string;
    mimeType: string;
  }): Promise<string>;

  setDirty(dirty: boolean): Promise<void>;
  setReady(input: { canEdit: boolean; canSave: boolean }): Promise<void>;
}
```

### 7.2 保存事务

`saveWorkingAsset` 必须使用乐观版本号：

```text
插件提交 bytes + expectedVersion
  -> 宿主校验插件身份、页面归属、格式声明和大小限制
  -> 写入临时文件
  -> 计算 hash
  -> 插件 Worker 或宿主协议确认格式可解析
  -> 创建新版本记录
  -> 更新 workingAssetId/currentVersionId
  -> 更新 derived content
  -> 标记索引任务
```

任一步失败都不能替换当前可用版本。`expectedVersion` 不匹配时返回冲突，插件必须重新读取并提示用户，不得静默覆盖。

持久化必须按“临时对象 -> hash/格式校验 -> 原子提交对象 -> 数据库事务追加版本并更新指针”执行。数据库失败时保留旧指针并回收未引用对象；文件提交成功但数据库事务失败时，孤立对象由一致性扫描回收。派生索引失败不回滚已保存格式版本。

### 7.3 Worker 协议

插件 Worker 提供通用格式适配接口：

```ts
interface KnowledgeFormatWorker {
  detect(input: {
    fileName: string;
    mimeType?: string;
    bytesBase64: string;
  }): Promise<{ formatId: string; confidence: number } | null>;

  parse(input: { formatId: string; bytesBase64: string }): Promise<unknown>;

  serialize(input: { formatId: string; document: unknown }): Promise<string>;

  derive(input: { formatId: string; document: unknown }): Promise<{
    contentText: string;
    contentMarkdown?: string;
  }>;
}
```

Worker 只处理插件自己的数据，不能获得宿主数据库、原始本地路径或未授权文件。

## 8. Excalidraw 插件首期

### 8.1 能力

- 读取 Excalidraw JSON；
- 保留未知字段和扩展字段；
- 编辑元素、文本、连接、组和应用状态；
- 生成合法 Excalidraw JSON；
- 导出 PNG/SVG；
- 派生标题、元素文本、标签和 Markdown 摘要；
- 对解析失败显示错误，不修改原始/工作版本。

### 8.2 插件内部结构

```text
knowledge-excalidraw/
  guyanTools.plugin.json
  src/ui/KnowledgeEditorPage.vue
  src/worker/format_worker.ts
  src/format/excalidraw_codec.ts
  src/format/excalidraw_derivation.ts
```

第三方编辑器库、格式 codec 和导出实现都放插件目录；宿主只依赖 SDK 的 `KnowledgeEditorHostApi`。

### 8.3 导入和打开

```text
用户选择 .excalidraw
  -> knowledge import 检测插件编辑器
  -> 写入 originalAsset
  -> 创建 workingAsset/version 1
  -> 创建 external_document page
  -> 路由到 plugin runtime page
```

### 8.4 编辑和保存

插件打开时从 `readWorkingAsset()` 读取 bytes，由 Worker parse；UI 只持有可编辑文档对象。用户保存时先 serialize，再调用 `saveWorkingAsset(expectedVersion)`，成功后调用 `saveDerivedContent`。

## 9. Drawio 后续阶段

Drawio 使用相同 `KnowledgeEditorHostApi` 和 Worker 协议：

- 第一阶段：声明 `.drawio`/`.xml`，完成检测、只读解析和错误展示；
- 第二阶段：接入 Drawio XML 编辑器，支持保存 XML；
- 第三阶段：补 SVG/PNG/PDF 导出、文本派生和格式版本兼容。

Drawio XML 不能直接当作 HTML 注入；任何 SVG/HTML 预览必须经过隔离渲染和 sanitizer，禁止执行内嵌脚本、事件处理器和外链资源。

## 10. 插件缺失、禁用和升级

### 插件缺失

页面仍显示：文件名、格式、原始资产、当前版本、最近保存时间和“打开原文件/导出当前版本”操作。不能自动转换为 Markdown 取代原文件。

### 插件禁用

已打开编辑器进入只读错误状态；宿主立即拒绝新的保存，撤销 sender-session 并释放插件视图。最近一个成功版本和原始资产始终保留。

### 插件升级

页面记录 `pluginSchemaVersion`。升级后插件必须通过 codec 迁移或声明不兼容；不兼容时保留原版本并禁止覆盖。

## 11. 安全与权限

- 新增 `knowledge.editors` 不是文件权限，不能绕过 `files.read`/`files.write`。
- 宿主通过插件身份将页面会话绑定到单个 `pageId`、`pluginId` 和 `editorId`。
- 插件只能读取当前页面授权的工作资产，不可枚举知识库资产。
- 文件大小、版本数、解析耗时和导出大小必须有上限。
- 保存使用临时文件、hash 和原子替换；失败保留旧版本。
- 插件 UI/Worker 不直接使用 Node/Electron/SQLite。
- 原始路径不传给插件；插件只看到 asset/version 句柄和 bytes。
- 导出路径必须由宿主通过保存对话框或受控 FileGrant 决定。
- 日志中不记录文件内容、完整路径或敏感文档数据。

## 12. 索引与搜索

插件在成功保存后返回 `contentText` 和可选 `contentMarkdown`。宿主将其写入页面派生字段并创建索引任务。索引失败不回滚格式文件，但页面必须显示索引失败状态并支持重试。

Excalidraw 文本派生至少包含：

- 文本元素文本；
- 页面/组标题；
- 可识别的链接文本；
- 文件名和格式名称。

## 13. 验收标准

### 平台

- manifest 可声明 `knowledgeEditors`，非法格式贡献被拒绝；
- 插件页可从知识库页面打开并接收正确的页面上下文；
- 插件只能通过 Host API 读取和保存当前工作资产；
- 卸载/禁用插件不会删除原始资产或工作版本。

### Excalidraw

- 导入 `.excalidraw` 后创建 external editor page；
- 编辑文本和图形后保存，重新打开结果保持；
- 保存失败时旧版本仍可读取；
- 导出 PNG/SVG 成功；
- 搜索可命中 Excalidraw 文本元素；
- 破损 JSON、未知版本和超大文件有明确错误。

### Drawio

- 可识别 `.drawio`/`.xml` 并打开只读编辑器；
- 不执行 XML/SVG 中的脚本和事件处理器；
- 后续完整编辑仍使用相同协议，不新增宿主格式分支。

## 14. 分阶段交付

### Phase 1：平台协议

- manifest contract/resolver/assembler 扩展；
- `KnowledgeEditorHostApi` contract、preload、main handler；
- 页面属性与资产版本 migration；
- plugin runtime route 上下文；
- 模拟编辑器 fixture 和安全测试。

### Phase 2：Excalidraw

- Excalidraw 插件工程；
- codec、Worker、编辑器 UI、保存/导出；
- 知识库导入匹配和页面创建；
- CDP/Electron smoke。

### Phase 3：Drawio 接入

- Drawio manifest 和只读解析插件；
- XML/SVG 安全测试；
- 后续完整编辑器按同一协议实现。

## 15. 风险与取舍

| 风险 | 处理 |
|---|---|
| 第三方编辑器包体过大 | 插件独立打包，不进入主知识库 chunk |
| 插件格式升级破坏数据 | 原始资产和版本记录不可变，保存前做迁移/校验 |
| 插件崩溃导致页面不可用 | 页面保留版本选择和原文件打开入口 |
| Excalidraw/Drawio 授权差异 | 每个插件单独核对许可证和分发条款，不写入宿主默认依赖 |
| 外部格式搜索内容不稳定 | 派生内容版本化并记录 extractor/plugin schema version |
| 大文件拖垮 UI | Worker 解析、大小上限、任务化导入和保存 |
