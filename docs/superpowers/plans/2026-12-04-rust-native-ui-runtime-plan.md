# Rust Native UI Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Windows-first 约束下，先交付可复用的 Slint/wgpu/GPUI Rust UI kits，再把完整截图流程迁移到宿主拥有的最高信任 Rust 内置插件，并保留 Electron fallback。

**Architecture:** Electron Main/PluginHost 管理 runtime、能力和窗口策略；Rust kits 从同一份 JSON token/contract/fixture 实现真实组件。截图产品使用 Slint 作为当前已验证的透明窗口候选，所有剪贴板、文件、OCR、知识库和 AI 操作通过 typed host capability 完成。

**Tech Stack:** Electron + TypeScript/Vitest, Rust 2021, Serde/JSON Schema, Windows Named Pipe, Slint, winit/wgpu, GPUI candidate, native capture, generated CSS/Rust tokens.

**Spec:** `docs/superpowers/specs/2026-12-04-rust-native-ui-runtime-design.md`

---

## Global Constraints

- 只在 Windows 做本轮窗口验证；不要在 WSL 上验证 GUI 行为，也不要据此声明 Linux 支持。
- Qt 不在范围内。
- `multi_platform_core` 不引入 GUI framework 依赖；native GUI workspace 保持在 `native_apps/`。
- renderer 不启动 native binary，不接收 endpoint/token/process handle。
- native runtime 只允许 host-owned built-in 或 approved signed binary；截图插件不可由 marketplace/local plugin flow 安装。
- 最高信任表示最高的 host-approved capability tier，不表示绕过 typed IPC、权限和能力路由。
- 大图像不通过 renderer giant base64；使用受限 native file/asset grant，后续再评估 binary/shared-memory channel。
- 不覆盖用户未提交的 dirty files：`AGENTS.md`、model plugin dist、home renderer、`knowledge_service.rs` 等变更必须保留。
- 目标指标不是实测结果。所有性能记录包括 Windows build、硬件、build profile、样本数、p50/p95 和脚本。

## Code Map

- `desktop/src/contracts/native_runtime.ts`: runtime、message、status、window policy contract。
- `desktop/src/main/native-runtime/`: endpoint、manager、supervisor、protocol、capability bridge、cleanup。
- `desktop/src/main/plugin-host/`: built-in native registration、trust、lifecycle、permission routing。
- `desktop/src/main/screenshot/` and `desktop/src/windows/screenshot/`: existing Electron fallback and current screenshot contract。
- `desktop/src/contracts/screenshot.ts`: capture mode、annotation、recognition、output contract baseline。
- `packages/ui-core/tokens/`: JSON token source, schema and generators。
- `packages/ui-core/native-components/`: P0 contract matrix and fixtures。
- `native_apps/crates/ui-tokens/`: generated Rust token API。
- `native_apps/crates/native-ui-contract/`: framework-neutral contract and fixture result types。
- `native_apps/crates/native-ui-kit-slint/`: real Slint P0 implementation。
- `native_apps/crates/native-ui-kit-wgpu/`: real low-level wgpu P0 implementation。
- `native_apps/crates/native-ui-kit-gpui/`: real GPUI P0 candidate implementation。
- `native_apps/apps/screenshot-native/`: built-in screenshot application。
- `docs/superpowers/verification/`: platform, fixture, screenshot parity and release evidence。

## Stage 0: Windows Platform Gate

**Outcome:** Preserve and formalize the already measured Windows facts before product implementation.

### Task 0.1: Confirm platform matrix and backend constraints

**Files:**

- Keep: `docs/superpowers/verification/2026-12-04-native-ui-platform-matrix.md`
- Review: `native_apps/prototypes/slint-transparent-window/`
- Review: `native_apps/prototypes/wgpu-overlay/`

- [x] Record Windows 11 build, detected adapters and Rust toolchain.
- [x] Record Slint frameless/transparent/always-on-top/clean-exit pass.
- [x] Record standard winit/wgpu HWND surface GPU startup/topmost/clean-exit pass.
- [x] Record wgpu transparent overlay pixel validation failure as a production blocker.
- [x] Record Linux as unsupported and WSL as excluded from GUI validation.
- [ ] Before release packaging, record signer, installer format and artifact staging requirements.

**Gate:** Slint is the current Windows screenshot production candidate. Standard wgpu HWND transparency cannot be selected for the production overlay until a DirectComposition/composition-surface implementation passes the same pixel test.

## Stage 1: Actual Rust UI Kits

**Outcome:** The shared JSON contracts become three real Rust component kits. This is the first product implementation stage after the platform gate and must finish before screenshot migration.

### Task 1.1: Define the kit adapter and semantic result boundary

**Files:**

- Create: `native_apps/crates/native-ui-contract/src/adapter.rs`
- Create: `native_apps/crates/native-ui-contract/src/result.rs`
- Modify: `native_apps/crates/native-ui-contract/src/lib.rs`
- Modify: `packages/ui-core/native-components/README.md`
- Create: `docs/superpowers/verification/2026-12-04-native-component-baseline.md`

- [x] Define `NativeKitAdapter` with `mount`, `apply_action`, `snapshot_semantics`, `snapshot_accessibility` and optional `capture_screenshot` operations.
- [x] Keep the adapter result surface available for framework-local behavior tests; shared design samples do not assert emitted events, focus, keyboard, IME or accessibility equality.
- [x] Make unavailable backends return `unavailable` plus a reason; never treat unavailable as pass.
- [x] Keep component IDs and public event names identical to `component-matrix.json`.
- [x] Add framework-local tests for event ordering, disabled activation, Escape dismissal, tab traversal and IME composition.

**Verification:** `cargo test --manifest-path native_apps/crates/native-ui-contract/Cargo.toml --offline --locked` and `pnpm run native-components:test`.

### Task 1.2: Implement `native-ui-kit-slint`

**Files:**

- Create: `native_apps/crates/native-ui-kit-slint/Cargo.toml`
- Create: `native_apps/crates/native-ui-kit-slint/src/lib.rs`
- Create: `native_apps/crates/native-ui-kit-slint/src/components.rs`
- Create: `native_apps/crates/native-ui-kit-slint/src/theme.rs`
- Create: `native_apps/crates/native-ui-kit-slint/src/fixture_adapter.rs`
- Create: `native_apps/crates/native-ui-kit-slint/tests/component_fixtures.rs`
- Keep: independent crate workspace (`[workspace]` in the kit crate manifest); do not add the kit to root `native_apps/Cargo.toml`.

- [x] Implement all P0 components: text, button, icon-button, card, panel-header, input, checkbox, switch, tabs, menu, menu-item, tooltip, dialog, select and setting-row.
- [x] Map generated tokens to Slint properties through the shared Slint theme global; remaining typography/spacing token coverage is still open.
- [x] Implement disabled, focus, hover, pressed, selected, open and validation state paths covered by the P0 contract; loading is not declared by the current P0 matrix.
- [x] Implement fixture action paths for input, menu, select, dialog and tabs; software-rendered fixture tests cover resulting state and events.
- [x] Expose fixture results through the real Slint adapter and generate deterministic light/dark software-rendered PPM screenshots; native-window DPI testing remains separate.
- [x] Verify the Slint preview executable and native window smoke on Windows; transparent production overlay remains separate.

**Verification:** `cargo test --manifest-path native_apps/crates/native-ui-kit-slint/Cargo.toml --offline --locked` plus the Windows fixture runner.

### Task 1.3: Implement `native-ui-kit-wgpu`

**Files:**

- Create: `native_apps/crates/native-ui-kit-wgpu/Cargo.toml`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/lib.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/layout.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/text.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/input.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/focus.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/accessibility.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/components.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/tests/component_fixtures.rs`

- [x] Implement the P0 widget model, layout/hit testing, input/IME state, structured accessibility snapshots and WGPU offscreen geometry renderer.
- [x] Implement deterministic layout, hit testing, focus traversal, keyboard activation and IME composition state.
- [x] Implement deterministic text metrics, cursor/selection editing and IME replacement; full font shaping remains a documented limitation.
- [x] Produce structured semantic accessibility snapshots for every P0 component; OS-native UIA/AccessKit bridge is not claimed.
- [ ] Keep transparent window support separate from kit validation; the known standard HWND transparency failure must not block semantic kit work or be marked solved.

**Verification:** `cargo test --manifest-path native_apps/crates/native-ui-kit-wgpu/Cargo.toml --offline --locked`; run the Windows opaque fixture host and record transparency as `deferred`.

### Task 1.4: Implement `native-ui-kit-gpui` as a real candidate

**Files:**

- Create: `native_apps/crates/native-ui-kit-gpui/Cargo.toml`
- Create: `native_apps/crates/native-ui-kit-gpui/src/lib.rs`
- Create: `native_apps/crates/native-ui-kit-gpui/src/components.rs`
- Create: `native_apps/crates/native-ui-kit-gpui/src/theme.rs`
- Create: `native_apps/crates/native-ui-kit-gpui/src/fixture_adapter.rs`
- Create: `native_apps/crates/native-ui-kit-gpui/tests/component_fixtures.rs`

- [x] Implement a GPUI P0 gallery with all component IDs and a fixture adapter; TestAppContext verifies rendered bounds and button interaction.
- [x] Run GPUI P0 fixture parity plus TestAppContext window rendering and click-event tests.
- [x] Build and test the candidate on Windows with the isolated direct crates.io Cargo cache; Linux remains deferred.
- [ ] Record dependency/build size, startup, idle CPU/memory, window behavior, token fidelity and maintenance risks for the later product decision.

### Task 1.5: Add the shared design-sample runner

**Files:**

- Create: `packages/ui-core/scripts/run-native-component-fixtures.mjs`
- Modify: `packages/ui-core/package.json`
- Modify: `package.json`
- Modify: `native_apps/crates/native-ui-contract/src/fixture_runner.rs`
- Modify: `native_apps/crates/native-ui-contract/tests/fixture_runner.rs`
- Modify: `docs/superpowers/verification/2026-12-04-native-component-baseline.md`

- [x] Validate the Web design fixture shape and execute the same design samples in Slint, wgpu and GPUI.
- [x] Keep event, focus, IME and accessibility behavior in framework-local tests rather than cross-framework comparisons.
- [x] Capture deterministic light/dark output per renderer where that kit exposes screenshot capture; native-window DPI matrix remains deferred.
- [x] Require every declared visual state to have both light and dark samples, while allowing each kit to choose its own layout and rendering details.
- [ ] Separate font rasterization differences from semantic/state failures.
- [x] Add `pnpm run native-components:fixtures` using crate-local offline locked tests; keep `pnpm run native-components:test` as the design-language fixture gate.

**Stage 1 Gate:** Passed for the declared Windows-first kit scope. Slint, wgpu and GPUI consume the same design samples and token vocabulary; each has independent local behavior tests and visual output tests. No cross-framework pixel, event, focus or accessibility-text equality is required. OS-native accessibility inspection, full font shaping, transparent windows and Linux remain deferred.

## Stage 2: Complete Native Screenshot Built-in Plugin

**Outcome:** `guyantools.screenshot-native` owns the complete screenshot interaction on Windows, while Electron remains a recoverable fallback until parity is proven.

### Task 2.1: Define the screenshot native session contract

**Files:**

- Create: `desktop/src/contracts/native_screenshot.ts`
- Modify: `desktop/src/contracts/screenshot.ts`
- Modify: `desktop/src/contracts/native_runtime.ts`
- Create: `native_apps/crates/native-screenshot-contract/Cargo.toml`
- Create: `native_apps/crates/native-screenshot-contract/src/lib.rs`
- Create: `docs/superpowers/verification/2026-12-04-native-screenshot-parity.md`

- [x] Model `region`, `window`, and `fullscreen` capture modes.
- [x] Model display layout, physical/logical coordinates, DPI, negative origins, bounds and selected source window.
- [x] Model annotation layers for rect, ellipse, arrow, line, text, pen, mosaic, highlight and number.
- [x] Model undo/redo/reset/cancel/confirm and session states: starting, selecting, editing, recognizing, outputting, completed, cancelled and failed.
- [x] Model OCR modes `local-heuristic`, `ai-vision` and `paddleocr-onnx` without putting model-specific loading into the UI kit.
- [x] Model outputs clipboard, file, pin, knowledge and AI as typed host requests with structured retryable errors.
- [x] Add serde/TypeScript parity tests and reject unbounded image payloads on the control channel.

### Task 2.2: Register the host-owned highest-trust built-in plugin

**Files:**

- Modify: `desktop/src/main/plugin-host/index.ts`
- Modify: `desktop/src/main/plugin-host/manifest_resolver.ts`
- Modify: `desktop/src/main/plugin-host/host_services.ts`
- Modify: `desktop/src/main/native-runtime/manager.ts`
- Modify: `desktop/src/main/native-runtime/supervisor.ts`
- Modify: `desktop/src/contracts/plugin_host.ts`
- Create: `desktop/resources/native-plugins/guyantools.screenshot-native/manifest.json`
- Create: `native_apps/apps/screenshot-native/Cargo.toml`
- Create: `native_apps/apps/screenshot-native/src/main.rs`

- [x] Register only the fixed plugin identity and packaged binary path.
- [ ] Add the highest built-in capability tier, but keep explicit channel declarations for display, capture, OCR, clipboard, file save, pin, knowledge and AI.
- [x] Prevent renderer and ordinary plugin routes from starting this runtime directly.
- [ ] Validate platform, architecture, regular file, canonical root, hash/signature and generation token before launch.
- [ ] Revoke capability grants on cancel, crash, stop, disable, uninstall and application quit.
- [ ] Add tests proving marketplace/local plugin manifests cannot self-declare this tier.

### Task 2.3: Implement native display discovery and selection overlay

**Files:**

- Modify: `native_apps/apps/screenshot-native/src/main.rs`
- Create: `native_apps/apps/screenshot-native/src/display.rs`
- Create: `native_apps/apps/screenshot-native/src/selection.rs`
- Create: `native_apps/apps/screenshot-native/src/window.rs`
- Create: `native_apps/apps/screenshot-native/tests/selection_geometry.rs`
- Modify: `desktop/src/main/screenshot/window.ts`
- Modify: `desktop/src/main/screenshot/ipc.ts`

- [x] Start from Electron shortcut/prewarm and receive a typed initial capture request.
- [x] Query display layout through the host and handle negative origins, mixed DPI and edge clamping.
- [x] Render the transparent selection overlay using the Slint kit on Windows.
- [x] Support region, window and fullscreen paths, plus confirm/cancel.
- [x] Validate returned bounds in the host before invoking capture, including source-window bounds within the captured session topology.
- [x] Keep the existing Electron window as fallback for native startup failure and unexpected native process exit.

### Task 2.4: Implement capture and annotation editor

**Files:**

- Create: `native_apps/apps/screenshot-native/src/capture.rs`
- Create: `native_apps/apps/screenshot-native/src/annotation.rs`
- Create: `native_apps/apps/screenshot-native/src/editor.rs`
- Create: `native_apps/apps/screenshot-native/src/history.rs`
- Modify: `multi_platform_core/src/screenshot/native_capture.rs` only if the existing API cannot represent the typed request
- Modify: `desktop/src/main/screenshot/capture.ts` only for host routing/fallback compatibility

- [x] Reuse the existing verified native capture API; do not claim it provides a persistent frame stream unless measured.
- [x] Render all nine annotation tools on output and edit them with screenshot-pixel coordinates converted from Slint logical coordinates.
- [x] Implement hit testing, selection handles and text editing; pen path capture, mosaic and highlight compositing are implemented.
- [x] Implement undo, redo, reset, cancel and confirm with deterministic history tests.
- [x] Ensure annotations remain inside the captured image through host validation and keep the native toolbars/status regions outside the editable image layer.
- [x] Return a host-approved native asset reference instead of giant renderer payloads.

### Task 2.5: Implement OCR and host-mediated outputs

**Files:**

- Create: `native_apps/apps/screenshot-native/src/recognition.rs`
- Create: `native_apps/apps/screenshot-native/src/output.rs`
- Modify: `desktop/src/main/screenshot/ipc.ts`
- Modify: `desktop/src/main/plugin-host/host_services.ts`
- Modify: `desktop/src/contracts/screenshot.ts`

- [x] Route local heuristic through typed host requests and return result/error events; AI vision and PaddleOCR remain typed unavailable paths.
- [x] Route clipboard writes through the host clipboard service.
- [x] Route file save through host file picker/path grant/atomic write logic.
- [x] Route pin-to-screen through host window policy and retain a lifecycle handle.
- [x] Route save-to-knowledge through the existing knowledge asset boundary.
- [x] Submit the created AI attachment through the existing AI/task boundary with explicit retry and cancellation. Renderer-owned assistant/provider/model selection is used; native does not receive model secrets.
- [ ] Add error/retry tests for unavailable OCR model, denied file path, clipboard failure, knowledge failure, AI timeout and host disconnect.

### Task 2.6: Integrate final result, fallback and parity verification

**Files:**

- Modify: `desktop/src/main/screenshot/window.ts`
- Modify: `desktop/src/main/screenshot/ipc.ts`
- Modify: `desktop/src/windows/screenshot/App.vue` only to preserve fallback and shared result shape
- Modify: `desktop/src/contracts/screenshot.ts`
- Create: `docs/superpowers/benchmarks/2026-12-04-screenshot-native-comparison.md`
- Modify: `docs/superpowers/verification/2026-12-04-native-screenshot-parity.md`

- [x] Make native start opt-in during development and keep Electron default until the parity gate passes.
- [ ] Test cold start, warm prewarmed start, shortcut-to-visible, shortcut-to-first-frame, selection completion, cancel latency, output completion, memory delta and cleanup.
- [ ] Test startup failure, native process crash, monitor topology change, DPI change, capture unavailable, OCR unavailable and host disconnect.
- [ ] Compare every existing output and annotation behavior from `desktop/src/contracts/screenshot.ts`; no feature may silently disappear.
- [ ] Enable native by default only after functional parity, acceptable accessibility behavior, fallback recovery and measured performance are recorded.

**Stage 2 Gate:** The full screenshot workflow works on Windows: capture, selection, annotations, OCR, clipboard, file save, pin, knowledge, AI, cancel, retry and crash fallback. Native output is semantically equivalent to Electron and all remaining visual differences are documented.

## Stage 3: Runtime Hardening and Packaging

**Outcome:** The built-in native app can be distributed and updated without weakening the trust boundary.

### Task 3.1: Harden binary resolution and capability lifecycle

**Files:**

- Modify: `desktop/src/main/plugin-host/manifest_resolver.ts`
- Modify: `desktop/src/main/plugin-host/manifest_resolver.test.ts`
- Modify: `desktop/src/main/native-runtime/supervisor.ts`
- Modify: `desktop/scripts/verify-plugin-platform.cjs`

- [ ] Reject path traversal, symlink escape, wrong platform/architecture, missing file, hash mismatch and unsigned artifact.
- [ ] Add quotas for message rate, pending requests, window count, restart count and startup duration.
- [ ] Ensure tokens and capability grants never enter command lines, persistent logs or crash reports.
- [ ] Add adversarial tests for forged plugin ID, stale generation, oversized frame, channel collision and repeated crash.

### Task 3.2: Stage and verify Windows artifacts

**Files:**

- Modify: `desktop/forge.config.ts` or the confirmed packaging config
- Modify: `desktop/package.json`
- Modify: `package.json`
- Create: `scripts/sync-native-ui-artifacts.cjs`
- Create: `docs/superpowers/verification/2026-12-04-native-ui-release-matrix.md`

- [ ] Stage the correct Windows architecture binary deterministically.
- [ ] Fail packaging if the declared native binary is missing or has wrong hash/architecture.
- [ ] Verify clean install, upgrade, rollback, disable, uninstall, app quit, tray-resident mode and orphan-process cleanup.
- [ ] Report code-signing status only after produced-package verification.

**Stage 3 Gate:** Built-in registration, process cleanup, artifact hash/signature and package smoke tests pass on Windows.

## Stage 4: Slint Lyrics Widget

**Outcome:** Reuse the proven kit/runtime for a low-load long-lived desktop widget.

### Task 4.1: Add playback contract and host event service

**Files:**

- Create: `desktop/src/contracts/playback.ts`
- Create: `desktop/src/main/media/playback_service.ts`
- Create: `desktop/src/main/media/playback_service.test.ts`
- Modify: `desktop/src/main/media/ipc.ts`
- Modify: `desktop/src/main/plugin-host/host_services.ts`

- [ ] Normalize title, artist, album, playing, position, duration, media ID, timestamp and sequence.
- [ ] Send initial snapshot and incremental events through capability routing.
- [ ] Add reconnect, seek, track change, pause and disconnect tests.

### Task 4.2: Build and validate the lyrics widget

**Files:**

- Create: `native_apps/apps/lyrics-widget/`
- Create: `docs/superpowers/verification/2026-12-04-lyrics-widget.md`

- [ ] Reuse `native-ui-kit-slint` and generated tokens.
- [ ] Keep lyrics source/matching/parsing/cache in the plugin, not in generic host services.
- [ ] Implement local interpolation, scroll/highlight, opacity and window preferences.
- [ ] Measure cold start, warm show, event-to-highlight, idle CPU, working set/private bytes and one-hour cleanup.

**Stage 4 Gate:** Windows widget remains synchronized after reconnect/seek/track change, does not poll while idle, and leaves no process/endpoint/subscription after disable.

## Stage 5: GPUI Product Decision

**Outcome:** Decide whether GPUI is a supported product backend based on the real Stage 1 kit and evidence, not a demo.

- [ ] Compare GPUI against Slint and wgpu on P0 fixture pass rate, Windows window behavior, startup, idle CPU/memory, binary/dependency size, accessibility and maintenance cost.
- [ ] Require a distinct capability or product value before adding GPUI to a product manifest.
- [ ] If rejected, retain the contract/fixture evaluation record and remove GPUI from production targets without removing stable Slint/wgpu kits.
- [ ] Record the decision in `docs/superpowers/verification/2026-12-04-gpui-evaluation.md`.

## Stage 6: Linux and Wider Platform Expansion

**Outcome:** Add only explicitly tested desktop targets.

- [ ] Select a named Linux distribution, compositor and desktop session.
- [ ] Validate transparent/frameless/topmost/input/multi-monitor/DPI behavior with a real desktop session, never WSL alone.
- [ ] Validate media integration, packaging, signing and artifact cleanup.
- [ ] Add the target to the release matrix only after native window and workflow tests pass.

## Cross-Stage Verification Commands

Run the narrow command set relevant to the changed stage:

```powershell
pnpm --dir desktop exec vitest run --config vite.main.config.ts src/main/native-runtime
pnpm --dir desktop run test:plugin-platform
pnpm --dir desktop run typecheck
pnpm --dir packages/ui-core run test
pnpm --dir packages/ui-core run build
pnpm run tokens:check
pnpm run native-components:test
cargo test --manifest-path native_apps/crates/native-ui-contract/Cargo.toml --offline --locked
cargo test --manifest-path native_apps/crates/native-ui-kit-slint/Cargo.toml --offline --locked
cargo test --manifest-path native_apps/crates/native-ui-kit-wgpu/Cargo.toml --offline --locked
cargo test --manifest-path native_apps/crates/native-ui-kit-gpui/Cargo.toml --offline --locked
```

For Windows GUI validation, launch the actual native executable and record the platform matrix, screenshot/pixel evidence, process cleanup and exact build profile. Do not run a blanket native clean while user-owned native artifacts or screenshot changes exist.

## Completion Criteria

- All claimed Rust kits have real P0 component implementations and shared semantic fixture results.
- The Windows screenshot built-in plugin owns the complete workflow and passes parity, fallback and performance gates.
- Highest-trust registration is host-owned, signed/hashed, capability-scoped and not marketplace-installable.
- Slint lyrics widget is stable on Windows and uses host-routed playback events.
- GPUI has an evidence-backed product decision.
- Linux support is either separately verified on a named desktop target or explicitly remains unsupported.
