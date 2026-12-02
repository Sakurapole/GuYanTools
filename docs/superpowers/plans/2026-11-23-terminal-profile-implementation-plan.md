# Terminal Profile Configuration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**一次完成本地/SSH 终端 Profile 配置、应用数据图片资源、Profile 外观渲染和嵌入式 Windows 管理员 PTY broker。

**Architecture:**本地 Profile 继续由 AppConfig 管理，SSH Profile 通过 Rust SQLite 记录扩展；renderer 只通过 typed preload IPC 使用图片资源和 session 能力。普通 PTY 继续走 `JsTerminalHost`，管理员本地 PTY 由 Windows broker 通过随机命名管道接入 main 的统一 TerminalHost session adapter，向 renderer 暴露同一套事件。

**Tech Stack:** Vue 3、Pinia、Electron IPC/preload、xterm.js、Rust 2021、portable-pty、SQLite migration、Windows named pipe/UAC。

**Spec:** `docs/superpowers/specs/2026-11-23-terminal-profile-design.md`

## Global Constraints

- 不绕过 preload；所有 renderer 能力必须有 contracts、preload 和 main handler。
- 不把本机图片绝对路径写入 AppConfig 或 SSH 数据库。
- 管理员模式必须嵌入当前 pane，UAC 取消不得降级为普通 shell。
- 保留旧全局背景作为 Profile 没有专属背景时的 fallback。
- 不回滚工作区中与本任务无关的用户改动。

---

### Task 1: Contract and migration tests

**Files:**
- Modify: `desktop/src/contracts/terminal.ts`
- Modify: `desktop/src/contracts/ssh.ts`
- Modify: `multi_platform_core/src/ssh/models.rs`
- Modify: `multi_platform_core/src/ssh/profile.rs`
- Create: `multi_platform_core/migrations/034_add_ssh_terminal_profile_fields.sql`
- Modify: `multi_platform_core/src/db/migration.rs`
- Test: `multi_platform_core/src/ssh/profile.rs` tests and desktop contract tests

- [ ] Add `TerminalProfileAppearance`, local Profile icon/admin/appearance fields, and broker session payload types.
- [ ] Add SSH terminal fields to Rust structs and TS DTOs as nullable/optional values.
- [ ] Add SQL columns with defaults/nullability and include migration `034_add_ssh_terminal_profile_fields`.
- [ ] Update all SSH SELECT/INSERT/UPDATE mappings and preserve existing records.
- [ ] Write failing Rust tests for default null fields, round-trip update, and old row compatibility.
- [ ] Run `cargo test --manifest-path multi_platform_core/Cargo.toml` for the focused module, then full Rust tests.

### Task 2: Terminal profile normalization and app-config compatibility

**Files:**
- Modify: `desktop/src/main/app-config/manager.ts`
- Modify: `desktop/src/contracts/app_config.ts`
- Modify: `desktop/src/windows/main/stores/terminal_store.ts`
- Modify: `desktop/src/windows/main/pages/Terminal/TerminalPage.vue`
- Test: `desktop/src/main/app-config/manager.test.ts` or focused terminal config test

- [ ] Normalize old `background` into `appearance.background`, default icon/font/admin fields, and retain old global background fallback.
- [ ] Merge system profiles with editable overrides by profile id while preserving system command discovery.
- [ ] Pass local cwd, env, args and admin into session creation; preserve existing config-file args behavior.
- [ ] Add SSH cwd application after successful connect through the existing safe shell quoting path.
- [ ] Add failing tests for old local profile normalization, system override merge, and fallback background resolution.

### Task 3: Profile media storage IPC

**Files:**
- Create: `desktop/src/contracts/terminal_profile_media.ts`
- Create: `desktop/src/main/terminal-profile-media/service.ts`
- Create: `desktop/src/main/terminal-profile-media/ipc.ts`
- Modify: `desktop/src/main/index.ts`
- Modify: `desktop/src/preload.ts`
- Create/modify: `desktop/src/main/terminal-profile-media/*.test.ts`

- [ ] Implement application-data `terminal-profile-assets` storage with SHA-256 deduplication and image MIME/size validation.
- [ ] Add `terminal-profile-assets` app protocol handler with path traversal rejection.
- [ ] Add `selectImage` and `saveImage` typed IPC; renderer receives only `app://` URL and metadata.
- [ ] Add reference cleanup after profile update/delete without deleting a still-referenced asset.
- [ ] Test data URL conversion, duplicate upload, invalid MIME, traversal, and cleanup.

### Task 4: Embedded Windows elevated PTY broker

**Files:**
- Create: `multi_platform_core/src/bin/guyantools_terminal_broker.rs`
- Modify: `multi_platform_core/Cargo.toml`
- Create: `desktop/src/main/terminal/broker_protocol.ts`
- Create: `desktop/src/main/terminal/elevated_broker.ts`
- Modify: `desktop/src/main/terminal/host.ts`
- Modify: `desktop/src/main/terminal/ipc.ts`
- Modify: `desktop/src/contracts/terminal.ts`
- Modify: `desktop/forge.config.ts` and native artifact copy scripts
- Test: broker protocol, session adapter, UAC cancellation cleanup

- [ ] Define framed protocol and strict message validation for hello/data/write/resize/state/exit/error/close.
- [ ] Implement Windows broker executable using portable-pty and named pipe client; reject non-Windows compilation paths cleanly.
- [ ] Implement main-side broker launcher using UAC `Start-Process -Verb RunAs`, one-time token, random pipe, timeout, and cleanup.
- [ ] Adapt broker sessions to the existing TerminalHost buffer/event API and session descriptors.
- [ ] Route renderer write/resize/kill through either normal host or broker adapter.
- [ ] Package broker binary as an extra resource and verify development/native build output.
- [ ] Test protocol framing, partial frames, malformed messages, disconnect, UAC cancel, and kill cleanup.

### Task 5: Local profile editor and profile lifecycle UI

**Files:**
- Modify: `desktop/src/windows/main/pages/Settings.vue`
- Modify: `desktop/src/windows/main/pages/Terminal/TerminalPage.vue`
- Modify: `desktop/src/windows/main/pages/Terminal/TerminalProfileIcon.vue`
- Modify/create: `desktop/src/windows/main/components/ui/IconPicker.vue` integration and terminal tests

- [ ] Add icon, cwd, admin, font family, size, weight, background color, image select/clear controls to the existing local editor.
- [ ] Allow editing system profiles via same-id override; retain custom profile create/copy/delete.
- [ ] Store image assets through terminal media IPC and remove stale references on replacement/delete.
- [ ] Show profile icon and metadata in local terminal sidebar; launching a profile sends the selected profile id.
- [ ] Add UI tests for default system override, admin visibility on Windows only, and serialized profile appearance.

### Task 6: SSH profile editor and terminal appearance

**Files:**
- Modify: `desktop/src/windows/main/pages/Terminal/SshProfileDialog.vue`
- Modify: `desktop/src/windows/main/pages/Terminal/SshSidebarTab.vue`
- Modify: `desktop/src/windows/main/stores/ssh_store.ts`
- Modify: `desktop/src/contracts/ssh.ts`
- Test: SSH dialog/store tests

- [ ] Add cwd, icon, font family, size, weight, background color/image controls.
- [ ] Include new fields in create/update payloads and preserve them during duplicate/delete/move operations.
- [ ] Keep administrator mode absent for SSH profiles.
- [ ] Add tests for round-trip edit and fallback values.

### Task 7: xterm rendering and per-pane style resolution

**Files:**
- Modify: `desktop/src/windows/main/pages/Terminal/TerminalViewport.vue`
- Modify: `desktop/src/windows/main/pages/Terminal/TerminalPage.vue`
- Modify: detached terminal renderer entry/components
- Test: terminal viewport style resolution and xterm option updates

- [ ] Pass resolved Profile appearance to every local/SSH pane.
- [ ] Apply font family, size, weight and background on xterm creation and live profile updates; refit without losing scroll state.
- [ ] Remove page-wide background as the primary source while retaining it as fallback.
- [ ] Verify split layouts can display different backgrounds/fonts simultaneously.

### Task 8: Integration verification

**Files:**
- Modify: `docs/desktop/Terminal/architecture.md`
- Modify: `docs/desktop/Terminal/requirements.md`
- Add focused verification scripts/tests if needed

- [ ] Run focused desktop tests, Rust tests, native debug build, and renderer build.
- [ ] Verify image files are copied under userData and URLs resolve through `app://terminal-profile-assets`.
- [ ] Verify local/SSH profile edit, launch cwd, independent appearance, image replacement, and global fallback.
- [ ] On Windows, verify normal and administrator profiles in the same current pane, UAC cancellation, broker disconnect and application exit cleanup.
- [ ] Run `git diff --check`, Prettier, desktop typecheck, and report any existing unrelated failures separately.

## Addendum: In-Terminal Unified Profile Management (2026-11-24)

The approved follow-up moves profile lifecycle and appearance editing out of Settings and into the terminal page. Local and SSH profile rows remain in their current sections/groups but expose the same right-click actions and open one profile editor. SSH credential, jump-host, folder, and connection behavior remains intact; local-only command, args, env, config file, and Windows admin fields are conditional editor sections. The toolbar-level background/personalization entry is removed; appearance is edited per profile and the global background remains only a compatibility fallback.

### Task A: Lock the interaction contract with focused tests
- Add terminal-page source/interaction tests for local and SSH profile context menus, the shared editor host, and removal of the page-level background action.
- Add an assertion that Settings no longer owns local profile CRUD controls.
- Run the tests and confirm they fail against the current UI before implementation.

### Task B: Extend the existing profile editor for local Profiles
- Reuse `SshProfileDialog.vue` as the single editor implementation with a discriminated `kind` (`local` or `ssh`) and optional local/SSH profile inputs.
- Keep shared identity/icon/cwd/font/background controls in one section; show local command/args/env/config/admin controls only for local Profiles and connection/auth/jump-host/folder controls only for SSH Profiles.
- Save local create/update/delete/duplicate operations through AppConfig; preserve same-ID system profile overrides.
- Continue using the existing typed SSH store APIs for SSH create/update/delete.

### Task C: Make the terminal sidebar the owner of profile lifecycle
- Add local Profile create and right-click actions for launch, edit, duplicate, delete, and default selection.
- Make SSH context actions use the same edit/duplicate/delete wording and the same editor host; preserve SSH connect/focus and group actions.
- Preserve folder tree drag/drop and SSH connection behavior.
- Remove the local Profile editor/list from `Settings.vue`; leave terminal-wide operational settings there.

### Task D: Remove page-level personalization and verify
- Remove the toolbar background action, page-level `UiPersonalizationConfig`, and unused page-scoped background editing state/functions.
- Resolve every pane's background/font from its local/SSH Profile, with global settings as fallback only.
- Run focused Vitest, renderer/main builds, `git diff --check`, and targeted TypeScript diagnostics. Report pre-existing typecheck errors separately.