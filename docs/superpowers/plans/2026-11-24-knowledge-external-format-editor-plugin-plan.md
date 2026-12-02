# Knowledge External Format Editor Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development) to implement this plan task-by-task. Track progress with Markdown checkboxes.

**Goal:** Add a secure plugin protocol for editable external knowledge formats, ship Excalidraw editing, and register Drawio as a read-only editor using the same protocol.

**Architecture:** Extend the existing plugin manifest and SDK, bind editor capabilities to host-created plugin WebContents sessions, and keep canonical format bytes in versioned knowledge assets. Knowledge pages resolve format contributions and host plugin pages; format parsing, editing, serialization, and safe preview remain inside each plugin.

**Tech Stack:** Electron, Vue 3, TypeScript, existing plugin SDK/host, Rust SQLite services and migrations, Vitest. No format-specific logic in the host renderer bundle or Rust core.

**Spec:** docs/superpowers/specs/2026-11-24-knowledge-external-format-editor-plugin-design.md

## Global Constraints

- Keep external_document as the page type; derived Markdown/text are search snapshots, never canonical format data.
- Never expose arbitrary knowledge asset enumeration, database paths, or caller-supplied page/plugin identity to plugins.
- knowledge_asset_versions is required; every successful save creates an immutable version and uses optimistic concurrency.
- Keep Excalidraw and Drawio as separate plugins; Drawio Phase 1 is read-only.
- Preserve all unrelated dirty worktree changes.

---

### Task 1: Manifest Contract and Validation

**Files:**
- Modify: desktop/src/contracts/plugin_host.ts
- Modify: desktop/src/main/plugin-host/manifest_resolver.ts
- Test: desktop/src/main/plugin-host/manifest_resolver.test.ts
- Modify: packages/plugin-vite/src/manifest.ts
- Test: packages/plugin-vite/tests/manifest.test.ts

- [x] Add contribution types and fail-first tests for valid declarations, duplicate IDs, invalid extensions, missing page references, worker requirement, and missing file permissions.
- [x] Validate identically in host and plugin-vite production packaging.
- [x] Run focused tests and package typechecks.

### Task 2: SDK Knowledge Editor API and Session Binding

**Files:**
- Modify: packages/plugin-sdk/src/contracts.ts
- Modify: packages/plugin-sdk/src/runtime.ts
- Modify: desktop/src/contracts/plugin_host.ts
- Modify: desktop/src/main/plugin-host/ipc.ts
- Modify: desktop/src/main/plugin-host/runtime_router.ts
- Create: desktop/src/main/plugin-host/knowledge_editor_sessions.ts
- Test: packages/plugin-sdk/tests/runtime.test.ts and desktop/src/main/plugin-host/knowledge_editor_sessions.test.ts

- [x] Add typed knowledgeEditor operations for context/read/save/derived/export/dirty/ready.
- [x] Wire the sender-session registry into a host-authorized knowledge-editor page launch; the current registry and IPC routes are present but no host path binds a real WebContents session yet.
- [x] Revoke sessions on WebContents destruction, plugin disable/unload, page replacement, and renderer failure.
- [x] Test authorization, revoked sessions, cross-page access, and read-only writes; stale-version conflict behavior belongs with Task 3.

### Task 3: Versioned Knowledge Asset Persistence

**Files:**
- Create: multi_platform_core/migrations/035_add_knowledge_asset_versions.sql
- Modify: multi_platform_core/src/db/migration.rs to register migration 035 and assert the table/indexes in migration tests
- Modify: multi_platform_core/src/models/knowledge.rs to add version row and save/read input models
- Modify: multi_platform_core/src/models/mod.rs to export new models
- Modify: multi_platform_core/src/services/knowledge_service.rs to add transaction-scoped version queries and optimistic-save metadata updates
- Modify: multi_platform_core/src/bindings/napi.rs to expose new database methods through JsDatabase
- Modify: multi_platform_core/index.d.ts only if generated N-API declarations require a checked-in contract update
- Modify: desktop/src/contracts/knowledge.ts for host payload/result types
- Modify: desktop/src/main/knowledge/ipc.ts for bounded reads, staging files, hash verification, atomic rename, and cleanup
- Modify: desktop/src/main/plugin-host/ipc.ts only for sender-bound session handlers; do not add asset APIs to the renderer preload
- Create: focused main-process versioned_asset_store.ts only if separating filesystem staging from the existing knowledge IPC improves testability
- Test: multi_platform_core/src/db/migration.rs and multi_platform_core/src/services/knowledge_service.rs unit tests, plus focused tests for file staging, transaction rollback, and stale-version rejection

- [x] Add knowledge_asset_versions with immutable storage path, version uniqueness, asset foreign key, and indexed current-version lookup; avoid altering knowledge_assets unless a pointer is proven necessary.
- [x] Reuse the existing asset root and size limit from desktop/src/main/knowledge/ipc.ts; current asset saves write directly with exclusive-create semantics, so version saves stage to a temporary file, hash and validate it, atomically rename it, then append the version row.
- [x] Add latest-version reads and current-version operations that return bytes through the host API, never storage paths; reject stale expectedVersion and preserve the old version on failures.
- [x] Add startup/save-path cleanup for unreferenced staged files and test duplicate hashes, empty/oversized bytes, database rollback, and concurrent stale saves.

### Task 4: Knowledge Import Matching and Editor Routing

**Files:**
- Modify: plugin contribution summary/assembler and plugin page descriptors
- Modify: desktop/src/windows/main/pages/Knowledge/KnowledgePage.vue
- Modify: knowledge asset import and page creation paths
- Modify: desktop/src/windows/main/pages/PluginRuntimePage.vue and route setup
- Test: resolver, import matching, and route/session integration tests

- [x] Match by normalized compound extension/MIME and resolve the first deterministic contribution match.
- [x] Create original and working assets plus external_document page metadata.
- [x] Open the contributed editor page with a host-bound session; provide missing/disabled plugin fallback with original/current version access.

### Task 5: Excalidraw Plugin

**Files:**
- Create: independent Excalidraw plugin package under the existing plugin workspace/catalog convention
- Add: codec, parser/derivation worker, editor UI, export path, manifest and tests
- Modify: workspace/catalog packaging only where required

- [x] Test Excalidraw JSON parsing, unknown-field roundtrip, derivation, corrupt/unsupported inputs, and export serialization.
- [x] Implement edit/save with version conflict handling and PNG/SVG export.
- [x] Keep the editor bundle and dependencies outside the host renderer bundle.

### Task 6: Drawio Read-Only Plugin

**Files:**
- Create: independent Drawio plugin package under the same plugin convention
- Add: manifest, bounded XML parser/preview, and security tests

- [x] Match .drawio/.xml and supported XML signatures and display a read-only diagram preview.
- [x] Ensure XML/SVG preview cannot execute scripts, event handlers, external resources, or external entities.
- [x] Leave save/edit capabilities absent until the later Drawio phase.

### Task 7: Verification and Documentation

**Files:**
- Modify: relevant knowledge/plugin documentation under docs/
- Modify: this plan with command results

- [x] Run focused Vitest suites, desktop typecheck/lint/build, and Rust tests for changed service/migration behavior.
- [x] Run packaged plugin build validation and Electron CDP smoke for external-file import, plugin opening, Excalidraw's clean initial state, version increment and stale-version rejection, plus Drawio node/edge rendering and read-only write denial. Synthetic CDP text input did not complete an Excalidraw edit gesture, so dirty-after-gesture and save-button clearing remain unverified.
- [x] Record failures attributable to the pre-existing dirty baseline separately; do not claim unrun checks.
