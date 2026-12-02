# Knowledge Original File Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make knowledge imports retain and preview original files directly, show complete filenames, and remove the new-import extraction/indexing path.

**Architecture:** Keep the existing asset database and `app://knowledge-assets` protocol, but make the import path write only original-file metadata and an external-document placeholder. Resolve preview type from the asset itself, and parse Office files only on demand through a main-process preview endpoint. Keep legacy extraction columns and index-job records readable for old data, but stop producing or exposing them for new imports.

**Tech Stack:** Electron main process, Vue 3, TypeScript, Rust/napi knowledge service, SQLite, existing ZIP/OpenXML parser.

**Spec:** `docs/superpowers/specs/2026-11-29-knowledge-original-file-preview-design.md`

## Global Constraints

- Do not delete or rewrite historical database migrations.
- Do not revert unrelated dirty-worktree changes.
- New imports must not call `extractKnowledgeText` or create an index job.
- Renderer must access original files only through the existing typed preload/`app://` boundaries.
- All new behavior needs a focused regression test before implementation.

### Task 1: Define the original-file preview contract

**Files:**

- Modify: `desktop/src/contracts/knowledge.ts`
- Modify: `desktop/src/preload.ts`
- Test: `desktop/src/windows/main/pages/Knowledge/knowledge_original_file_preview.test.ts`

**Interfaces:**

- Produce `KnowledgeOriginalFilePreview` with `kind`, optional `text`, `html`, `sheets`, `slides`, and `error` fields.
- Produce `KnowledgeApi.previewAsset(assetId: string): Promise<KnowledgeOriginalFilePreview>`.

- [x] **Step 1: Write the failing contract/source test.** Assert that the contract exposes `previewAsset` and no longer requires new-import fields for extracted text or index jobs.
- [x] **Step 2: Run the focused test and verify it fails because the API contract is absent.**
- [x] **Step 3: Add the preview result types and preload bridge.** Keep legacy read-only index-job types temporarily for old records, but remove them from the new import result contract.
- [x] **Step 4: Run the focused test and typecheck.**

### Task 2: Stop extraction and index-job creation during import

**Files:**

- Modify: `desktop/src/main/knowledge/ipc.ts`
- Modify: `multi_platform_core/src/models/knowledge.rs`
- Modify: `multi_platform_core/src/services/knowledge_service.rs`
- Modify: `multi_platform_core/src/bindings/napi.rs`
- Test: `desktop/src/main/knowledge/ipc.test.ts` or source-level knowledge import test
- Test: Rust knowledge service tests

**Interfaces:**

- `ImportKnowledgeDocumentInput` accepts original-file metadata only for new imports.
- `ImportKnowledgeDocumentResult` returns `{ asset, document, duplicateAsset }` without a newly-created index job.

- [x] **Step 1: Add a failing test proving import code does not call `extractKnowledgeText` and the result has no new index job.**
- [x] **Step 2: Run the test and verify the current import path fails because it calls the extractor and creates `indexJob`.**
- [x] **Step 3: Remove extraction from `importKnowledgeFiles` and make Rust import create/update the external-document placeholder with empty content text and no index job.** Preserve old job/list/cancel methods for historical records, but do not invoke them from import.
- [x] **Step 4: Update preload/store result handling and run desktop plus Rust focused tests.**

### Task 3: Serve assets from the configured storage root and add on-demand preview

**Files:**

- Modify: `desktop/src/main/index.ts`
- Modify: `desktop/src/main/knowledge/ipc.ts`
- Modify: `desktop/src/main/knowledge/text_extractor.ts` or extract a preview-only module
- Test: `desktop/src/main/knowledge/text_extractor.test.ts`
- Modify: `desktop/src/contracts/knowledge.ts`
- Modify: `desktop/src/preload.ts`
- Test: `desktop/src/main/index.asset_protocol.test.ts`
- Test: preview parser tests

**Interfaces:**

- `previewAsset(assetId)` reads the stored original file and returns the preview DTO without persisting extracted text.
- `app://knowledge-assets/id/...` resolves both default and configured custom roots with containment checks.

- [x] **Step 1: Add failing tests for custom-root asset serving and preview DTOs for text, image, PDF, DOCX, XLSX, and PPTX.**
- [x] **Step 2: Run tests and verify the current protocol fails for custom roots and no preview endpoint exists.**
- [x] **Step 3: Implement root resolution from knowledge config and add the typed preview handler.** Reuse the existing ZIP/OpenXML parsing helpers only at preview time.
- [x] **Step 4: Run focused main-process tests and renderer typecheck.**

### Task 4: Render original files and show complete names

**Files:**

- Modify: `desktop/src/windows/main/pages/Knowledge/components/KnowledgeTreeNode.vue`
- Modify: `desktop/src/windows/main/pages/Knowledge/KnowledgePage.vue`
- Modify: `desktop/src/windows/main/stores/knowledge_store.ts`
- Test: `desktop/src/windows/main/pages/Knowledge/knowledge_original_file_preview.test.ts`

**Interfaces:**

- Tree item title is the complete `node.title`, backed by `asset.originalName` for imported documents.
- Detail view uses `previewAsset` and never renders `page.contentText` as extracted-document content.

- [x] **Step 1: Add failing source/layout tests for complete filename display, no extraction error/section, and direct preview selection.**
- [x] **Step 2: Run tests and verify the current UI still truncates names and renders extracted text/index jobs.**
- [x] **Step 3: Update tree CSS to allow the full filename, remove extraction/index-job UI, and render preview DTOs for text/Markdown/code, images, PDF, DOCX, XLSX, and PPTX.**
- [ ] **Step 4: Run knowledge page tests, lint, formatting, and renderer build.** Full lint remains blocked by the unrelated existing `TerminalProfileIcon.vue` unused import.

### Task 5: Full verification

**Files:**

- No new production files.

- [x] **Step 1: Run all knowledge tests.**
- [ ] **Step 2: Run TypeScript, ESLint, Prettier, and renderer build.**
- [x] **Step 3: Run `cargo test --manifest-path multi_platform_core/Cargo.toml`.**
- [x] **Step 4: Review the diff for accidental generated artifacts and report that Electron visual verification was or was not performed.** Relevant diff checked; no Electron visual verification was performed.
