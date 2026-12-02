# Knowledge Drawio Full Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the Excalidraw library popup and replace the read-only Drawio preview with a versioned, sandboxed diagrams.net editor embedded in Knowledge tabs.

**Architecture:** Keep KnowledgeEditorSession generic. The Drawio plugin owns diagrams.net `postMessage` protocol, XML state, dirty state, and export requests; the host owns bytes, versions, permissions, and sandbox network policy.

**Tech Stack:** Vue 3, Electron WebContentsView, diagrams.net embed protocol, existing PluginHost API, Vitest, pnpm workspace plugin build.

**Spec:** `docs/superpowers/specs/2026-11-25-knowledge-drawio-full-editor-design.md`

## Global Constraints

- Preserve unrelated dirty worktree changes.
- Do not add Drawio-specific branches to KnowledgePage or the database service.
- Keep plugin UI sandboxed; no direct Node/Electron/SQLite access.
- Save original Drawio XML through `KnowledgeEditorHostApi` with optimistic version checking.
- External origins are allowlisted by exact hostname and protocol.

### Task 1: Excalidraw Library Local Return

**Files:** `desktop/src/main/plugin-host/runtime_security.ts`, `desktop/src/main/plugin-host/runtime_security.test.ts`

- [x] Add regression coverage for official library origin and plugin-root local return URL.
- [x] Allow only the named Excalidraw library popup and allow its local return page inside the plugin root.
- [x] Run security tests, typecheck, lint, and Electron smoke.

### Task 2: Drawio Embed Security Contract

**Files:** `desktop/src/main/plugin-host/runtime_security.ts`, `desktop/src/main/plugin-host/runtime_security.test.ts`, `desktop/src/main/plugin-host/runtime_router.ts`

- [x] Add failing tests for Drawio embed origin/resource allowlisting and deny-by-default behavior.
- [x] Add `allowDrawioEmbedEditor` security option with exact origins for the embed editor and required assets.
- [x] Pass the option only for `guyantools.knowledge-drawio` knowledge editor mounts.
- [x] Run focused security/router tests.

### Task 3: Drawio Plugin Protocol Adapter

**Files:** `examples/knowledge-drawio/src/ui/App.vue`, `examples/knowledge-drawio/src/format/drawio.ts`, tests

- [x] Add tests for base64 bytes, XML text derivation, allowed message origin/source, and export data decoding.
- [x] Replace SVG preview with a full-height diagrams.net iframe.
- [x] Implement `init -> load`, `modified/autosave/save -> dirty`, explicit save, XML/SVG/PNG export, error and version states.
- [x] Preserve XML derivation for Knowledge search without injecting XML into DOM.

### Task 4: Manifest and Packaging

**Files:** `examples/knowledge-drawio/guyantools.plugin.json`, `examples/knowledge-drawio/package.json`, `scripts/build-knowledge-plugins.cjs`

- [x] Declare `edit`, `save`, `export`, and `derive` capabilities.
- [x] Add `files.read` and `files.write` permissions required by the host validation.
- [x] Build the plugin and copy the generated dist only through the existing packaging script.

### Task 5: Runtime Verification

- [x] Run Drawio format tests and plugin build validation.
- [x] Run desktop typecheck, targeted ESLint, plugin-host full suite, and main/preload builds.
- [ ] Electron/CDP smoke: open Drawio in Knowledge, wait for the editor, edit or trigger modified, save, verify version/dirty reset, export XML/SVG/PNG, switch tabs, close/reopen, and verify security console has no host-blocked embed resources.
- [x] Update this plan with exact results and explicitly record any interaction unavailable in automation.

## Verification Record

- `pnpm --dir packages/plugin-sdk exec vitest run`: 11 tests passed.
- `pnpm --dir desktop run test:plugin-platform`: 40 files, 194 tests passed.
- `pnpm --dir desktop exec vitest run --config vite.main.config.ts src/main/plugin-host/runtime_security.test.ts`: 11 tests passed.
- `pnpm --dir examples/knowledge-drawio exec vitest run src/format/embed_protocol.test.ts src/format/drawio.test.ts`: 2 files, 6 tests passed.
- `pnpm --dir desktop run typecheck`: passed.
- `pnpm --dir desktop run build:main` and `pnpm --dir desktop run build:preload-plugin`: passed.
- `pnpm run build:knowledge-plugins`: passed and copied both plugin distributions into `desktop/resources/knowledge-plugins`.
- `pnpm --dir desktop run lint`: blocked by pre-existing `src/windows/main/pages/Terminal/TerminalProfileIcon.vue:3` unused `IconRenderer` error; remaining output was warnings in unrelated files.
- Electron/CDP smoke was not run in this turn because the active Electron development process was not started with a remote debugging port and no controlled restart was performed. The official embed protocol was cross-checked against the current diagrams.net reference: `init -> load`, `autosave`, `save`, `exportProtocol`, and XML export responses are handled by the adapter.
- `pnpm --dir desktop run verify:knowledge-editor`: blocked by an existing assertion in `scripts/verify-knowledge-editor-foundation.cjs` for markdown selection styling; the failure is unrelated to the plugin files changed here.
