# Knowledge tldraw Canvas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended; use executing-plans for inline execution). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace the knowledge canvas with a tldraw React island supporting rich content, flowchart shapes, alignment, snapping, and existing page persistence.

**Architecture:** Vue/Pinia remains the page and persistence boundary. A React root mounts inside a Vue wrapper, tldraw owns canvas interactions and document records, and throttled snapshots return to the Vue store. Persist only a new tldraw document envelope; remove V1/V2 canvas code without migration.

**Tech Stack:** Vue 3, React, React DOM, TypeScript, Vite, tldraw, existing CodeMirror/marked/sanitizer/asset APIs, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-25-knowledge-tldraw-canvas-design.md`

## Global Constraints

- No V1/V2 canvas data migration; remove old converters and references.
- React is renderer-local and cannot call Electron, preload, SQLite, or IPC.
- Persist tldraw document snapshots only; session state is not page content.
- Use existing knowledge page/store/IPC and asset boundaries.
- Markdown uses the current sanitizer; code runs only in the isolated Worker and output is transient.
- Alignment and drag snapping share one pure geometry implementation.
- Preserve unrelated dirty worktree changes and do not track build artifacts.

---

### Task 1: Replace Legacy Canvas Boundaries

**Files:** `KnowledgePage.vue`, `knowledge_store.ts`, new tldraw codec tests; delete old canvas components/utilities once replacement is wired.

- [ ] Add a failing test that page/store use the new tldraw draft boundary and do not import V1/V2 symbols.
- [ ] Run it and confirm failure against the current imports.
- [ ] Define the new draft type and replace store parse/serialize calls with the new codec boundary.
- [ ] Replace the canvas page slot with `KnowledgeTldrawCanvas`.
- [ ] Remove V1/V2 imports, conversion helpers, old components/utilities/tests after `rg` confirms no active references.
- [ ] Run the focused test and `rg -n "knowledge_canvas_v2|KnowledgeInfiniteCanvas|KnowledgeCanvasEditor|migrateCanvasDocument" desktop/src`.

### Task 2: Add React/tldraw Toolchain

**Files:** root/desktop manifests, lockfile, `desktop/vite.renderer.config.ts`, React type shim, toolchain test.

- [ ] Add a failing import/build probe for React island and tldraw CSS/module resolution.
- [ ] Run it and record missing dependency or JSX transform failure.
- [ ] Add compatible pinned React, React DOM, types, tldraw, and Vite React plugin.
- [ ] Register React plugin while preserving Vue plugin, aliases, and renderer entries.
- [ ] Update lockfile with approved install command and inspect unrelated churn.
- [ ] Run toolchain test and `pnpm --dir desktop run typecheck`.

### Task 3: Implement Document Envelope and Store Codec

**Files:** `knowledge_tldraw_codec.ts`, codec tests, `knowledge_store.ts`, contracts if required.

**Interfaces:** `KnowledgeTldrawDocument` with a `TLStoreSnapshot`, `parseKnowledgeTldrawDocument`, `serializeKnowledgeTldrawDocument`, `createDefaultKnowledgeTldrawDocument`, `deriveKnowledgeCanvasText`.

- [ ] Write failing tests for default, JSON round-trip, malformed input, document-only persistence, and text derivation from rich text/Markdown/code/flowchart records.
- [ ] Run focused Vitest and confirm missing-module failure.
- [ ] Implement envelope/default without V1/V2 fallback.
- [ ] Implement deterministic Markdown/plain-text derivation from custom shapes and built-in text/geo labels.
- [ ] Update draft sync, dirty comparison, save payload, and save methods.
- [ ] Run codec and knowledge-store tests.

### Task 4: Implement React Island Lifecycle

**Files:** `KnowledgeTldrawCanvas.vue`, `KnowledgeTldrawApp.tsx`, tldraw types, lifecycle test.

- [ ] Add failing lifecycle tests for mount, snapshot load, change emission, page switch, readonly update, unmount, and stale mount protection.
- [ ] Run focused tests and confirm failure first.
- [ ] Implement Vue host, `createRoot`, prop synchronization, and one cleanup path.
- [ ] Implement tldraw store/editor, snapshot load, document-scope listener, throttled emission, and cleanup.
- [ ] Keep document and session state separate; selection changes never emit page content.
- [ ] Run lifecycle tests and renderer typecheck.

### Task 5: Implement Custom Knowledge Shapes

**Files:** ShapeUtils for rich text, Markdown, code, flowchart, references; tests; React entry.

- [ ] Add failing tests for defaults, creation, text extraction, invalid props, and flowchart node kinds.
- [ ] Run them and confirm ShapeUtils are missing.
- [ ] Implement typed ShapeUtils and register once outside React render.
- [ ] Implement rich-text editing with explicit contenteditable event boundaries.
- [ ] Implement Markdown editing/preview through existing sanitizer/marked pipeline.
- [ ] Implement CodeMirror code editing and Worker run action without persisted output.
- [ ] Implement start/end, process, decision, input/output, document, database, and subprocess geometries.
- [ ] Implement page/Todo/asset shapes through IDs and Vue callbacks.
- [ ] Run shape tests and renderer build.

### Task 6: Add Flowchart Tools and Bindings

**Files:** tldraw tool/menu and binding helpers, tests, React entry.

- [ ] Add failing tests for each node kind, arrow binding, node movement, and deletion cleanup.
- [ ] Run tests and confirm behavior is missing.
- [ ] Add toolbar/menu entries and keyboard-safe creation tools.
- [ ] Bind arrows to compatible shapes and let tldraw update endpoints on movement.
- [ ] Remove stale bindings with deleted nodes.
- [ ] Run focused tests and renderer interaction smoke test.

### Task 7: Add Alignment, Distribution, and Snapping

**Files:** pure geometry module/tests, alignment adapter/tests, React entry.

**Interfaces:** `CanvasBounds`, `alignBounds`, `distributeBounds`, `findSnapGuides`.

- [ ] Add failing tests for six alignment commands, two distribution axes, negative coordinates, overlap, rotated page bounds, and zoom-independent snap.
- [ ] Run tests and confirm failure before implementation.
- [ ] Implement page-space bounds and alignment functions.
- [ ] Implement edge/center candidates and guide output.
- [ ] Apply alignment in one tldraw transaction per command.
- [ ] Connect snapping to drag lifecycle and render guides only during active gestures.
- [ ] Run geometry/alignment tests and confirm both flows use shared helpers.

### Task 8: Integrate Store, Assets, Save, and UI

**Files:** `KnowledgePage.vue`, `knowledge_store.ts`, wrapper, React entry, integration tests.

- [ ] Add failing tests for load, dirty state, explicit save, asset/page/Todo callbacks, and close-before-save.
- [ ] Run tests and confirm current path cannot satisfy the new envelope.
- [ ] Replace canvas branch and preserve existing asset/link handlers.
- [ ] Route document changes to `updateCanvasDraft`; retain existing notifications.
- [ ] Implement save flush and page/tab dirty checks.
- [ ] Verify asset insertion crosses Vue callback and React has no preload access.
- [ ] Run integration and existing knowledge page/store tests.

### Task 9: Remove Legacy Code and Update Docs

**Files:** remaining legacy canvas files, superseded docs, KnowledgeBase development docs, new operations document.

- [ ] Search and classify `knowledge_canvas_v2`, `knowledge_canvas.ts`, old component names, and migration functions.
- [ ] Delete only obsolete code after integration passes.
- [ ] Document new format, no-migration behavior, React lifecycle, Shape catalog, alignment, snapping, and license check.
- [ ] Run Markdown heading/fence checks and scoped `git diff --check`.

### Task 10: Full Verification and Manual Smoke Test

- [ ] Run focused codec, shape, lifecycle, tool, geometry, alignment, and integration Vitest suites.
- [ ] Run `pnpm --dir desktop run typecheck`.
- [ ] Run `pnpm --dir desktop run lint`.
- [ ] Run `pnpm --dir desktop run build:renderer`.
- [ ] Launch desktop and verify canvas creation, rich text/Markdown/code, flowchart bindings, alignment, guides, save/reopen, and island cleanup.
- [ ] Verify legacy references are absent, no generated artifacts are tracked, and license prerequisite is recorded.
- [ ] Record exact commands/results and explicitly list unverified manual checks.
