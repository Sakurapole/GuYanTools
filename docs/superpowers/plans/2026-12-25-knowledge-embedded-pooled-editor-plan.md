# Knowledge 内嵌 pooled 编辑器实施计划

> 目标：将 Knowledge 外部格式编辑器留在 `/knowledge` 的现有 tab 内，接通 pooled Worker、Remote UI、KnowledgeEditorSession 和版本化资产保存。
> 规格：`docs/superpowers/specs/2026-12-25-knowledge-embedded-pooled-editor-design.md`

## 全局边界

- 不把 Knowledge 编辑器导航到 `/plugins/runtime/...` 独立页面。
- 不把独立 native tool-window 作为产品编辑路径。
- 不向插件或 native runtime 暴露绝对路径、数据库路径或原始 Electron IPC。
- 保留 legacy WebContentsView editor 兼容路径。
- pooled editor 使用 RemoteWidgetSessions page session。
- 保存继续复用 Knowledge asset version、hash、expectedVersion 和 derived content。
- 保留现有工作区中与本计划无关的未提交改动。

## Phase 0 规格冻结与基线

### Task 0.1 记录当前阻断

文件：

- `desktop/src/windows/main/pages/Knowledge/components/KnowledgeEmbeddedEditor.vue`
- `desktop/src/windows/main/pages/Plugins/plugin_surface.ts`
- `desktop/src/main/plugin-host/runtime_router.ts`
- `desktop/src/main/plugin-host/knowledge_editor_sessions.ts`

验收：

- 测试证明 pooled editor 当前进入阻断提示。
- 测试证明 legacy editor 仍可走旧路径。
- 三个 Knowledge example 的构建和测试结果已记录。

### Task 0.2 固定资源 approval hash

文件：

- `desktop/src/main/plugin-host/execution/approved_workers.json`

验收：

- 三个 Knowledge builtin 的 SHA 与实际 `dist/worker.js` 一致。
- admission 测试通过。

## Phase 1 pooled Knowledge page session

### Task 1.1 扩展 Remote page mount contract

文件：

- `desktop/src/contracts/plugin_host.ts`
- `desktop/src/preload.ts`
- `desktop/src/main/plugin-host/ipc.ts`
- `desktop/src/main/plugin-host/remote_widget_sessions.ts`
- `desktop/src/main/plugin-host/remote_widget_sessions.test.ts`

改动：

- `mountRemotePage` 增加 `knowledgeEditor` 元数据。
- `PageMountInput` 保存 editor metadata。
- page session 生成独立 remoteSessionId。
- 增加 Knowledge page mount callback。
- 增加 `onClosed(remoteSessionId, reason)`。

验收：

- 普通 Remote UI page 行为不变。
- Knowledge page mount 携带 metadata。
- A/B 两个 page session 的 frame/input 互不串线。
- close、worker crash、workspace switch 都触发 onClosed。

### Task 1.2 建立 pooled editor binding

文件：

- `desktop/src/main/plugin-host/knowledge_editor_sessions.ts`
- `desktop/src/main/plugin-host/knowledge_editor_sessions.test.ts`
- `desktop/src/main/plugin-host/index.ts`
- `desktop/src/main/plugin-host/runtime_router.ts`

改动：

- 增加 `editorSessionToken`。
- legacy senderId 继续作为兼容索引。
- pooled 路径使用 token、runtimeId、remoteSessionId 交叉校验。
- remote mount 成功后绑定 `createKnowledgeEditorSession` 返回的 handlers。
- remote close 回调撤销 token。

验收：

- 未绑定 token 的调用被拒绝。
- token 交叉使用返回 OWNER_MISMATCH。
- worker reload 后旧 token 失效。
- plugin disable、workspace change 和窗口销毁清理全部 token。

### Task 1.3 增加 scoped SDK API

文件：

- `packages/plugin-sdk/src/contracts.ts`
- `packages/plugin-sdk/src/runtime.ts`
- `packages/plugin-sdk/src/knowledge_editor.ts`
- `packages/plugin-sdk/tests/runtime.test.ts`

改动：

```ts
api.knowledgeEditor.forSession(editorSessionToken)
```

所有 editor API 调用携带 token。

验收：

- legacy API 保持兼容。
- pooled API 不依赖隐式 active session。
- SDK channel 测试覆盖 token 传输。

## Phase 2 Knowledge renderer 内嵌 surface

### Task 2.1 抽取 RemotePluginSurface

文件：

- `desktop/src/windows/main/pages/Plugins/RemotePluginPage.vue`
- `desktop/src/windows/main/pages/Plugins/remote_plugin_surface.ts`
- `desktop/src/windows/main/pages/Knowledge/components/KnowledgeEmbeddedEditor.vue`

改动：

- 复用 shadow root、resize、visibility、focus、overlay 和 remote frame 逻辑。
- 普通插件页继续使用 RemotePluginPage。
- KnowledgeEmbeddedEditor 在 pooled editor 模式使用同一个 surface。
- Knowledge editor surface 不切换路由。

验收：

- URL 始终为 `/knowledge`。
- surface 位于当前 Knowledge tab 内容区域。
- tab 切换只改变 visibility 和 interactive。
- 不创建第二个编辑器标题栏或独立窗口。

### Task 2.2 Knowledge tab dirty/close handshake

文件：

- `desktop/src/windows/main/pages/Knowledge/KnowledgePage.vue`
- `desktop/src/windows/main/pages/Knowledge/components/KnowledgeEmbeddedEditor.vue`
- `desktop/src/main/plugin-host/knowledge_editor_sessions.ts`

改动：

- dirty 状态使用 clean/dirty/saving/conflict/closing 状态机。
- close 前请求 editor 状态。
- 用户确认后 forceClose。
- system close 直接 revoke 并保留原始资产。

验收：

- 未保存编辑会阻止 tab 静默关闭。
- 保存中不会被强行 revoke。
- 插件 crash 不会损坏原始资产。

## Phase 3 三个格式插件迁移

### Task 3.1 Excalidraw

文件：

- `examples/knowledge-excalidraw/guyantools.plugin.json`
- `examples/knowledge-excalidraw/src/ui/page.ts`
- `examples/knowledge-excalidraw/src/ui/Page.vue`
- `examples/knowledge-excalidraw/src/worker.ts`

改动：

- 增加 `knowledgeEditors`。
- 增加 `files.read/files.write`。
- 用 `knowledgeEditor.forSession()` 替换文档内容的 `storage.self` 读写。
- 保留 widget 的私有最近摘要能力。

### Task 3.2 Drawio

文件：

- `examples/knowledge-drawio/guyantools.plugin.json`
- `examples/knowledge-drawio/src/ui/page.ts`
- `examples/knowledge-drawio/src/ui/Page.vue`
- `examples/knowledge-drawio/src/worker.ts`

改动：

- 增加 `.drawio` format。
- 通过 KnowledgeEditorHostApi 读写 XML。
- 保留本地 XML parser 和 SVG preview。
- 将后续 diagrams.net embed 安全策略改为 contribution 驱动。

### Task 3.3 Text

文件：

- `examples/knowledge-text/guyantools.plugin.json`
- `examples/knowledge-text/src/ui/page.ts`
- `examples/knowledge-text/src/ui/Page.vue`
- `examples/knowledge-text/src/worker.ts`

改动：

- 增加 text 和 markdown formats。
- UTF-8 bytes 使用 `readWorkingAsset/saveWorkingAsset`。
- 通过 `saveDerivedContent` 更新搜索快照。
- 保留 widget 的最近摘要能力。

### Task 3.4 构建、签名和 admission

文件：

- `desktop/scripts/build-knowledge-plugins.cjs`
- `desktop/src/main/plugin-host/execution/approved_workers.json`

验收：

- 三个 manifest validate 通过。
- 三个 plugin test 通过。
- resources dist 与 approval SHA 一致。
- builtin pooled admission 通过。

## Phase 4 Rust 高性能核心

### Task 4.1 nativeCore 文档模型

文件：

- `native_apps/apps/text-editor/*`
- `native_apps/crates/runtime-protocol/*`
- `desktop/src/main/plugin-host/native_core_service.ts`
- `packages/plugin-sdk/src/native_core.ts`

改动：

- `String` 迁移到 rope 或 piece table。
- 增加 range read/write。
- 增加 format、search、diagnostics、undo、redo 通道。
- 保持 Rust core 不直接访问 Knowledge 路径。

验收：

- 10 MiB、50 MiB、100 MiB fixture 首屏和滚动测试。
- native runtime 控制消息不超过 1 MiB。
- 文件通过分块读取和保存。

### Task 4.2 tree-sitter 和 LSP

- tree-sitter 作为独立语言解析层。
- LSP 使用独立 child process 和 JSON-RPC。
- LSP 退出不影响 Knowledge asset session。
- renderer bundle 不引入 npm 代码编辑器包。

## Phase 5 可选的 Rust native visual surface

这不是第一阶段交付项。

如果 WebContentsView + Rust nativeCore 仍不能满足性能目标，再做 Windows-only child surface。

候选改动：

- native runtime manifest 增加 `surface: 'embedded-child'`
- Electron main window HWND 传给 native bootstrap
- GPUI/winit 增加 parent HWND
- bounds、DPI、focus、IME 和 visibility 同步
- native child crash、window close 和 session revoke

禁止直接把当前 top-level tool-window 宣称为 Knowledge 内嵌实现。

## 验证矩阵

| 领域 | 验证 |
|---|---|
| Manifest | 三个插件 validate，format matching，permission validation |
| Pooled runtime | Remote page session、Knowledge binding、worker reload、close cleanup |
| Knowledge | 导入、打开、编辑、保存、derived content、版本递增、冲突拒绝 |
| UI | URL 保持 `/knowledge`，tab/visibility/dirty/close 行为 |
| Plugin | Excalidraw、Drawio、Text 真实 format workflow |
| Rust | cargo test、native protocol、range read/write、大文件性能 |
| 安全 | cross-token owner mismatch、workspace mismatch、revoked session、无绝对路径 |

## 当前进度和限制

- [x] 三个插件已经声明 `knowledgeEditors`、format、`files.read` 和 `files.write`。
- [x] 三个插件优先使用 `knowledgeEditor.forSession(token)`，没有 scoped session 时保留 storage fallback。
- [x] pooled editor session 已使用 editor token、runtimeId 和 remoteSessionId 做交叉校验。
- [x] Knowledge renderer 已在 `/knowledge` tab 内挂载 pooled Remote UI surface。
- [x] 同一插件多文档并行使用 token + remoteSessionId 隔离，close handshake 和版本冲突状态机已接通。
- [x] editor deep-link 会回到 Knowledge，并在消费后清理路由参数，普通插件页面保留原有行为。
- [x] Knowledge host 在建立 session 时再次校验 extension 和 MIME format matching。
- [x] `saveDerivedContent` 支持 `expectedVersion`，三个格式插件都会带版本提交派生内容。
- [x] SDK 提供无窗口的 `createNativeDocumentCoreApi()` facade，映射 Rust `document.*` 方法。
- [ ] 当前 GPUI text-editor 仍是独立 native tool-window 原型，尚未接入 Knowledge surface。
- [x] `pnpm --dir desktop run typecheck:ts5` 已通过。完整 renderer 套件仍有一个既有 tldraw 样式断言失败。

## Verification Record

- `pnpm --dir packages/plugin-sdk run test` 通过，23 个测试文件，270 个测试通过。
- SDK nativeCore facade 测试新增后，plugin-sdk 总计 271 个测试通过。
- `pnpm --dir packages/plugin-vite run test` 通过，3 个测试文件，8 个测试通过。
- Knowledge editor、asset save、remote page 和事件 focused tests 通过，53 个测试通过。
- Knowledge renderer focused tests 通过，22 个测试通过。
- 三个 Knowledge example 的 build、validate、test 均通过。
- Excalidraw 4/4、Drawio 4/4、Text 3/3 plugin tests 通过。
- 三个 resources worker 已重新生成，approval SHA 已同步。
- `cargo test --manifest-path native_apps/apps/text-editor/Cargo.toml --locked` 通过，16 个测试通过，新增 piece-table nativeCore。
- `pnpm --dir desktop run test:main` 通过，137 个测试文件，940 个测试通过，10 个跳过。
