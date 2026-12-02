# Knowledge Tabs and Embedded Format Editors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add closeable multi-page tabs to the Knowledge page and host Excalidraw/Drawio inside the active Knowledge content area while preserving sandboxing and per-document sessions.

**Architecture:** KnowledgePage owns an in-memory tab collection keyed by knowledge page ID. Ordinary pages render through existing Vue editors. Each open external-format tab gets an independent sandboxed WebContentsView and sender-bound KnowledgeEditorSession; the PluginRuntimeRouter tracks these views by window and host-generated mount ID, hiding inactive views and disposing each view/session on close or lifecycle teardown.

**Tech Stack:** Electron 37 WebContentsView, Vue 3, TypeScript, Pinia, existing PluginHost IPC/SDK, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-25-knowledge-tabs-embedded-format-editors-design.md`

## Execution Record (2026-11-25)

- Implemented the Knowledge tab strip, selection/neighbor-close behavior, and sandboxed per-tab plugin view lifecycle.
- Fixed the missing-UI-entry path so it is validated before creating a WebContentsView or registering a sender session.
- Desktop typecheck passed; focused Knowledge tab tests passed (7/7); focused session/manifest/router tests passed (34/34); full plugin-host suite passed (40 files, 191 tests); targeted ESLint passed; renderer build passed with the existing large-chunk warning.
- Electron/CDP smoke verified five simultaneous tabs (Markdown, block, canvas, Drawio, Excalidraw); both format editors opened without leaving `#/knowledge`; Drawio rendered read-only; Excalidraw scene text and dirty state remained unchanged after switching away and back; canceled close retained the view; confirmed close disposed the view; neighbor close and closing the final tab behaved correctly.
- Still unverified: Excalidraw saving and version increment, plugin-disable teardown in the running app, and a standalone Vue lifecycle test. RuntimeRouter unit tests cover multi-view ownership/cleanup and plugin teardown.

## Global Constraints

- Keep tab state in memory only; do not add database persistence or restart restoration.
- Keep plugin UI sandboxed in WebContentsView; do not use iframe or shared DOM rendering.
- Keep every external editor session bound to its actual sender, page, asset, plugin, editor, and format.
- Do not weaken plugin permission checks, format contribution checks, optimistic versioning, or Drawio read-only enforcement.
- Preserve ordinary Knowledge page autosave, draft recovery, keyboard behavior, and current bottom-bar navigation.
- Preserve unrelated dirty worktree changes; modify only files listed below and any strictly required focused test/config files.

---

### Task 1: Knowledge Tab State Model

**Files:**
- Create: `desktop/src/windows/main/pages/Knowledge/knowledge_tabs.ts`
- Create: `desktop/src/windows/main/pages/Knowledge/knowledge_tabs.test.ts`
- Modify: `desktop/src/windows/main/pages/Knowledge/KnowledgePage.vue`

**Interfaces:**
- `KnowledgeTab`: `{ id: string; nodeId: string; title: string; pageType: KnowledgePageType; dirty: boolean; editorMountId?: string }`.
- `openKnowledgeTab(tabs, tab)`: de-duplicate by `nodeId`, return the existing/new tab collection and activated tab ID.
- `closeKnowledgeTab(tabs, activeTabId, tabId)`: remove one tab and activate the right neighbor, otherwise the left neighbor, otherwise `null`.
- `setKnowledgeTabDirty(tabs, tabId, dirty)`: update only the identified tab.

- [x] **Step 1: Write tests first** for opening first tab, de-duplicating an already-open page, preserving order, closing inactive tab, closing active tab with right/left/empty fallback, and changing dirty state on only one tab.
- [x] **Step 2: Run the focused test and confirm it fails** because the module/functions are absent.
- [x] **Step 3: Implement the minimal pure tab operations** without coupling them to Pinia, router, or Electron.
- [x] **Step 4: Re-run the focused test and confirm it passes.**

### Task 2: Knowledge Page Tab Strip and Page Selection

**Files:**
- Modify: `desktop/src/windows/main/pages/Knowledge/KnowledgePage.vue`
- Modify: `desktop/src/windows/main/pages/Knowledge/knowledge_tabs.ts`
- Test: `desktop/src/windows/main/pages/Knowledge/knowledge_tabs.test.ts`

**Interfaces:**
- `openTabs` is the ordered source of open knowledge pages; `activeTabId` is the only active content identity.
- Left-tree selection resolves or opens a tab through the Task 1 operations.
- The existing `store.selectedNode`/`selectedPage` data is synchronized to the active tab; opening a tab loads/selects its node before rendering.

- [ ] **Step 1: Add tests for tab-state edge cases discovered while wiring route/tree selection**, including repeated tree selection and selection of a page whose details fail to load (do not create a broken tab).
- [ ] **Step 2: Run those focused tests and verify the new cases fail.**
- [x] **Step 3: Wire a semantic tab strip above the Knowledge content panel** with page-type icon/title, `aria-selected`, keyboard focus, and a named close button on each tab. The close action for a dirty tab must await the existing confirmation dialog and leave state untouched on cancel.
- [x] **Step 4: Make tree selection activate/open the matching tab and make close choose the neighbor specified by the spec.** The final close shows a Knowledge empty state while preserving the selected library/space and tree.
- [x] **Step 5: Run Knowledge tab tests and desktop typecheck.**

### Task 3: Multi-View Plugin Runtime Router

**Files:**
- Modify: `desktop/src/contracts/plugin_host.ts`
- Modify: `desktop/src/preload.ts`
- Modify: `desktop/src/main/plugin-host/ipc.ts`
- Modify: `desktop/src/main/plugin-host/index.ts`
- Modify: `desktop/src/main/plugin-host/runtime_router.ts`
- Modify: `desktop/src/main/plugin-host/runtime_router.test.ts`

**Interfaces:**
- Add `PluginKnowledgeEditorViewInput` with `pluginId`, `pageId`, `editorId`, `formatId`, `knowledgePageId`, `assetId`, and initial `bounds`; renderer does not supply a mount ID.
- `PluginHostApi.mountKnowledgeEditor(input): Promise<{ mountId: string }>` returns a host-generated opaque ID.
- `PluginHostApi.updateKnowledgeEditorView(mountId, bounds, visible): Promise<void>` changes only a view owned by the requesting main window.
- `PluginHostApi.unmountKnowledgeEditor(mountId): Promise<void>` destroys only that view and revokes its sender session.
- Router registry is keyed by `BrowserWindow.id` and host-generated `mountId`; regular route-mounted plugin pages retain current behavior.

- [x] **Step 1: Write failing RuntimeRouter tests** for two knowledge views in one window, hide/show and bounds updates, unmounting one without affecting the other, sender session revoke, and bulk window/plugin teardown.
- [ ] **Step 2: Run the focused RuntimeRouter test and verify the new assertions fail.**
- [x] **Step 3: Add typed IPC/preload contracts and host handlers.** Validate enabled plugin, declared page/editor/format, `open` capability, save permissions, and the page/asset relationship before mounting.
- [x] **Step 4: Implement multi-view registry and lifecycle cleanup.** Each view gets its own WebContents, runtime registrations, and KnowledgeEditorSession; hide inactive views without destruction; close/revoke on tab close, destroyed webContents, plugin disable/uninstall, and window close.
- [x] **Step 5: Run RuntimeRouter, session, manifest, and IPC focused tests plus desktop typecheck.**

### Task 4: Embedded Editor Host Component

**Files:**
- Create: `desktop/src/windows/main/pages/Knowledge/components/KnowledgeEmbeddedEditor.vue`
- Create: `desktop/src/windows/main/pages/Knowledge/components/KnowledgeEmbeddedEditor.test.ts` if a Vue component test harness is available; otherwise test the lifecycle adapter in a focused composable test.
- Modify: `desktop/src/contracts/plugin_host.ts`
- Modify: `desktop/src/preload.ts`

**Interfaces:**
- Props: `active`, `pluginId`, `pageId`, `editorId`, `formatId`, `knowledgePageId`, `assetId`.
- Emits: `ready(mountId)`, `dirty(mountId, dirty)`, `error(message)`.
- Component obtains its mount ID from the host, observes its content rectangle, synchronizes bounds/visibility, and unmounts exactly its own view in `onBeforeUnmount`.

- [ ] **Step 1: Add lifecycle tests** for mount once, bounds changes, hide/show, failed mount cleanup, and unmount on component removal; verify new test failure before implementation.
- [x] **Step 2: Implement the component** with ResizeObserver, zero-size guard, stale async mount protection, and one cleanup path.
- [x] **Step 3: Run the component/lifecycle test and desktop typecheck.**

### Task 5: Route External Documents Into Knowledge Tabs

**Files:**
- Modify: `desktop/src/windows/main/pages/Knowledge/KnowledgePage.vue`
- Modify: `desktop/src/windows/main/pages/Knowledge/components/KnowledgeEmbeddedEditor.vue`
- Modify: `desktop/src/windows/main/pages/Plugins/PluginRuntimePage.vue` only if shared logic is needed; do not route embedded editors through it.
- Test: `desktop/src/windows/main/pages/Knowledge/knowledge_tabs.test.ts`

- [ ] **Step 1: Add regression coverage** that opening a matching editor creates/activates the document tab without calling the router and reopening the same document focuses the existing tab.
- [ ] **Step 2: Run the test and verify it fails against the current `router.push` flow.**
- [x] **Step 3: Replace the external editor route push with tab activation and an embedded editor entry** carrying the existing plugin/editor/format/page/asset identity.
- [x] **Step 4: Feed host dirty state into the owning knowledge tab.** On editor-ready, use capability information to set dirty/close behavior; preserve Drawio read-only status.
- [x] **Step 5: Ensure switching tabs only hides inactive plugin views; closing the tab unmounts only its view.**
- [x] **Step 6: Run Knowledge tab tests, plugin host focused tests, and desktop typecheck.**

### Task 6: End-to-End Lifecycle, Visual, and Regression Verification

**Files:**
- Modify: `docs/superpowers/plans/2026-11-25-knowledge-tabs-embedded-format-editors-plan.md` with actual command results.
- Modify other files only if a failing test identifies a required fix within this spec.

- [x] Verify five simultaneous tabs: Markdown, block, canvas, Excalidraw, and Drawio across repeated open/switch/close flows.
- [ ] Verify Excalidraw edits remain in its scene after switching away and back; save increments version; dirty close cancel preserves the view; confirmed close revokes it. Scene/dirty retention, cancel, and confirmed close were verified; save/version increment remains unverified.
- [x] Verify Drawio renders in the Knowledge content area, remains read-only, and does not add a bottom-bar plugin tab.
- [ ] Verify disabling the Drawio/Excalidraw plugin closes or invalidates its embedded views and revokes every associated session.
- [x] Run `pnpm --dir desktop run typecheck`.
- [x] Run the focused tab, session, and RuntimeRouter Vitest suites. (No standalone Vue lifecycle harness exists.)
- [x] Run `pnpm --dir desktop run build:renderer`.
- [x] Run `pnpm --dir desktop run test:plugin-platform`.
- [x] Run the scoped `git diff --check` and confirm no generated plugin dist/resources were added. The full worktree check still reports an unrelated pre-existing blank line in `packages/ui-vue/src/generated/stencil-proxies.ts`.
- [x] Record unverified manual interactions explicitly; do not mark a requirement passed from typecheck or unit tests alone.
