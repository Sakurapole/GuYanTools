# Rust Native UI Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a secure, cross-platform runtime for selected Rust-native windows while keeping Electron as GuYanTools' host, permission authority, and plugin manager.

**Architecture:** Add one versioned local IPC and lifecycle contract shared by native UI backends. Generate Web and Rust design tokens from one JSON source. Deliver Slint long-lived widgets and a winit/wgpu screenshot overlay as separate backends; evaluate GPUI only after the runtime and first two use cases are measurable.

**Tech Stack:** Electron + TypeScript/Vitest, Rust 2021, JSON Schema/Serde, Named Pipe/Unix Domain Socket, Slint, winit, wgpu; GPUI is experimental and not a required production dependency.

**Spec:** `docs/superpowers/specs/2026-12-04-rust-native-ui-runtime-design.md`

## Global Constraints

- Keep native GUI dependencies out of `multi_platform_core` N-API/Flutter crate; use an independent Rust workspace under `native_apps/`.
- Native UI execution is limited to built-in or signed trusted plugins until a separate security review approves broader distribution.
- Renderer code never launches native binaries or receives raw socket/token/process handles.
- Every host capability is namespaced, permission-checked, bounded, and routed through Electron main/PluginHost.
- Do not change unrelated dirty files; in particular, inspect current screenshot/native-capture diffs before any later integration.
- Generated CSS/Rust token artifacts are reproducible; JSON is the sole source of design token values.
- Targets are not evidence. Record platform, hardware, build profile, sample count, p50/p95, and the exact measurement method.
- Qt is excluded. GPUI must not become a production dependency before its evaluation gate passes.

## Code Map

- `desktop/src/contracts/native_runtime.ts`: typed Electron-side runtime, message, status, and window policy contracts.
- `desktop/src/main/native-runtime/`: native process manager, endpoint transport, protocol validation, capability bridge, lifecycle cleanup, and window registry.
- `desktop/src/main/plugin-host/`: integrate native runtime as a PluginHost-owned runtime; preserve existing plugin trust and lifecycle rules.
- `desktop/src/preload.ts`: expose only typed renderer requests for user actions such as open/show/hide/status; never expose transport credentials.
- `packages/ui-core/tokens/`: token source, schema, generator, generated-version metadata, and parity tests.
- `packages/ui-core/native-components/`: framework-neutral component IDs, props/state/event contracts, JSON fixtures, and migration matrix derived from `gt-*` contracts.
- `native_apps/Cargo.toml`: independent workspace for `runtime-protocol`, `runtime-sdk`, `slint-host`, and `wgpu-overlay`.
- `native_apps/crates/native-ui-contract/`: Rust mirror of component contracts and fixture runner types; it must not contain framework rendering code.
- `native_apps/crates/native-ui-kit-slint/`: Slint implementations of the shared component contract.
- `native_apps/crates/native-ui-kit-gpui/`: GPUI implementations of the shared component contract.
- `native_apps/crates/native-ui-kit-wgpu/`: winit/wgpu implementations, hit testing, focus, keyboard/IME, and platform accessibility bridge for the shared component contract.
- `multi_platform_core/src/`: add only platform-neutral serialized playback types or capture interfaces if the existing service contract cannot be reused; do not add UI framework crates here.
- `docs/superpowers/verification/`: platform and release evidence after implementation stages land.

## Stage 0: Freeze Decisions and Prove Toolchain Feasibility

**Outcome:** A checked-in validation matrix and two throwaway prototypes settle target OS, transport crates, native packaging, Slint licensing, and wgpu window features before product integration.

### Task 0.1: Record platform and packaging matrix

**Files:**
- Create: `docs/superpowers/verification/2026-12-04-native-ui-platform-matrix.md`

- [ ] Record supported Windows versions and one initial Linux desktop target (distribution, X11/Wayland session, compositor).
- [ ] Record Rust toolchain, target triples, signing requirements, installer format, and expected native executable locations.
- [ ] Record the runtime behaviors that need platform validation: transparent window, always-on-top, all-workspaces, click-through, multi-monitor/DPI bounds, and shutdown.
- [ ] Record the media metadata integration candidate per OS and explicitly identify unsupported/missing platform implementation.
- [ ] Mark each item as decision, prototype result, or unverified assumption.

### Task 0.2: Validate native UI framework and license constraints

**Files:**
- Create: `native_apps/prototypes/slint-window/` (throwaway until gate review)
- Create: `native_apps/prototypes/wgpu-overlay/` (throwaway until gate review)
- Update: `docs/superpowers/verification/2026-12-04-native-ui-platform-matrix.md`

- [ ] Build and launch a frameless transparent Slint window on Windows.
- [ ] Build and launch a winit/wgpu window on Windows and the selected Linux target.
- [ ] Test DPI scaling, resize, hide/show, always-on-top, click-through where supported, and clean shutdown.
- [ ] Record framework license notices, dependency tree, binary size, cold start, steady idle CPU, and working set.
- [ ] Remove prototypes that fail the gate or explicitly retain them as non-shipping experiments; do not make production runtime depend on unverified features.

**Gate:** Do not start Stage 1 transport/runtime implementation until Windows and the initial Linux target can build and launch at least one native window. Any unsupported window behavior is recorded as a backend/platform limitation.

## Stage 1: Native Runtime Protocol and Host Lifecycle MVP

**Outcome:** Electron can start, handshake with, invoke, receive events from, and stop a fake native runtime securely. No real UI or third-party native plugin is enabled yet.

### Task 1.1: Define shared message schema and errors

**Files:**
- Create: `native_apps/crates/runtime-protocol/Cargo.toml`
- Create: `native_apps/crates/runtime-protocol/src/lib.rs`
- Create: `native_apps/crates/runtime-protocol/src/message.rs`
- Create: `native_apps/crates/runtime-protocol/src/error.rs`
- Create: `desktop/src/contracts/native_runtime.ts`
- Create: `desktop/src/main/native-runtime/protocol.ts`
- Test: `desktop/src/main/native-runtime/protocol.test.ts`

**Interfaces:**
- Envelope fields are `version`, `type`, optional `id`, optional `channel`, optional `sequence`, and optional typed `payload`/`error`.
- Request IDs are unique per generation; response errors use `{ code, message, retryable }` with no raw stack sent to renderer.
- Protocol version starts at `1`; reject unsupported major versions and unknown message types.
- Maximum message size is 1 MiB for control messages; binary/frame payloads are excluded from this stage.

- [ ] Write TypeScript tests for valid request/response/event, wrong version, missing ID, unknown type, malformed payload, and oversize input.
- [ ] Implement runtime validators without trusting TypeScript compile-time types at the process boundary.
- [ ] Define matching Rust Serde enums/structs and serialization tests using shared JSON fixtures.
- [ ] Add shared fixtures for handshake, ping/pong, request, response, event, and structured error.
- [ ] Run focused Vitest and `cargo test --manifest-path native_apps/Cargo.toml -p guyantools-runtime-protocol`.

### Task 1.2: Implement authenticated local transport

**Files:**
- Create: `desktop/src/main/native-runtime/local_endpoint.ts`
- Create: `desktop/src/main/native-runtime/local_endpoint.test.ts`
- Modify: `desktop/src/main/native-runtime/protocol.ts`
- Modify: `native_apps/crates/runtime-protocol/src/transport.rs`

**Interfaces:**
- `LocalEndpoint.start(): Promise<{ address: string; sessionToken: string }>`
- `LocalEndpoint.close(): Promise<void>` and repeated close is safe.
- Transport accepts one runtime generation and validates token/pluginId/generation before dispatch.
- Windows uses a private Named Pipe; Linux uses a permission-restricted Unix Domain Socket under the app runtime directory. Loopback fallback binds only `127.0.0.1` and requires a random per-start token.

- [ ] Add tests for token acceptance/rejection, wrong plugin ID, stale generation, concurrent second client, endpoint close, and loopback bind address.
- [ ] Create endpoint paths in a per-user private directory; set restrictive permissions and remove stale owned socket files only after checking their type and parent.
- [ ] Add frame length prefix, UTF-8/JSON validation, 1 MiB cap, request timeout, and bounded pending-request/event queues.
- [ ] Implement Rust client handshake and reconnect refusal for stale sessions.
- [ ] Verify no endpoint binds to `0.0.0.0` and no session token is logged or returned by preload APIs.

### Task 1.3: Add NativeRuntimeManager and fake process

**Files:**
- Create: `desktop/src/main/native-runtime/manager.ts`
- Create: `desktop/src/main/native-runtime/supervisor.ts`
- Create: `desktop/src/main/native-runtime/manager.test.ts`
- Create: `native_apps/crates/runtime-sdk/Cargo.toml`
- Create: `native_apps/crates/runtime-sdk/src/lib.rs`
- Create: `native_apps/tests/fake-native-runtime/`
- Modify: `desktop/src/main/plugin-host/index.ts`
- Modify: `desktop/src/main/plugin-host/ipc.ts`
- Modify: `desktop/src/preload.ts`
- Modify: `desktop/src/contracts/plugin_host.ts`

**Interfaces:**
- `NativeRuntimeManager.start(pluginId, manifest, generation): Promise<NativeRuntimeHandle>`
- `NativeRuntimeManager.stop(pluginId, reason): Promise<void>` and `stopAll(reason): Promise<void>` are idempotent.
- Runtime states: `starting | handshaking | ready | visible | hidden | draining | stopped | crashed | disabled`.
- The fake process implements handshake, ready, ping/pong, a sample command, one event, and graceful shutdown.

- [ ] Test allowed state transitions and reject transitions from stale generations.
- [ ] Test handshake failure, startup timeout, unexpected exit, duplicate stop, pending request rejection, and bounded restart/backoff behavior.
- [ ] Spawn only a manifest-resolved executable under the verified plugin install root; never accept an executable path from renderer input.
- [ ] Add PluginHost-owned startup/cleanup hooks using the same enable/disable/uninstall/start-failure lifecycle boundary as existing runtimes.
- [ ] Add renderer-facing typed status/show/hide commands through preload; do not expose `address`, `sessionToken`, process object, or arbitrary channel invocation.
- [ ] Verify focused runtime tests, plugin-platform tests, desktop typecheck, and plugin platform verifier.

**Stage Gate:** Fake runtime can be started and stopped through PluginHost; invalid credentials and undeclared commands fail; repeated failure leaves no process, endpoint, command route, or event listener.

## Stage 2: JSON Design Token Source and Rust/Web Generation

**Outcome:** Existing Web Components keep their current token output while Rust UI code receives generated tokens and reusable component contracts from the same source set.

### Task 2.1: Define token schema and extract current values

**Files:**
- Create: `packages/ui-core/tokens/schema.json`
- Create: `packages/ui-core/tokens/tokens.json`
- Create: `packages/ui-core/tokens/themes.light.json`
- Create: `packages/ui-core/tokens/themes.dark.json`
- Create: `packages/ui-core/tokens/components.json`
- Test: `packages/ui-core/tests/token-source.test.ts`
- Modify: `packages/ui-core/src/styles/tokens.css`
- Modify: `packages/ui-core/src/styles/themes/light.css`
- Modify: `packages/ui-core/src/styles/themes/dark.css`

- [ ] Extract every currently exported CSS token without changing its name or value in the initial migration.
- [ ] Schema-check token names, types, units, semantic color groups, themes, component variants, and version.
- [ ] Add a parity test that compares generated CSS custom properties with the current documented token set.
- [ ] Run the parity test before switching CSS files to generated output and capture the current Web snapshots.

### Task 2.2: Generate CSS and Rust tokens reproducibly

**Files:**
- Create: `packages/ui-core/scripts/generate-tokens.mjs`
- Create: `packages/ui-core/tests/generated-token-parity.test.ts`
- Create: `native_apps/crates/ui-tokens/Cargo.toml`
- Create: `native_apps/crates/ui-tokens/src/lib.rs`
- Modify: `packages/ui-core/package.json`
- Modify: root `package.json`
- Modify: generated token CSS files

**Interfaces:**
- `pnpm run tokens:generate` regenerates CSS, Rust constants, and `tokens-version.json` deterministically.
- `pnpm run tokens:check` fails when generated artifacts differ from source.
- Rust API exposes typed `ThemeMode`, `ColorToken`, `TypographyToken`, `SpacingToken`, and `ComponentTokenSet` values without runtime parsing.

- [ ] Add generator tests for stable ordering, CSS escaping, alpha colors, px/rem units, missing theme values, and invalid token names.
- [ ] Generate Rust enums/structs and compile the standalone `ui-tokens` crate.
- [ ] Replace hand-maintained token CSS contents with generated artifacts while preserving package exports.
- [ ] Run `pnpm --dir packages/ui-core run test`, `pnpm --dir packages/ui-core run build`, and `pnpm run tokens:check`.
- [ ] Compare Storybook/Web snapshots before and after; any visual change must be separately explained and approved.

### Task 2.3: Version and broadcast complete theme state

**Files:**
- Modify: `desktop/src/contracts/plugin_host.ts`
- Modify: `desktop/src/main/plugin-host/theme_bridge.ts`
- Modify: `desktop/src/main/plugin-host/theme_bridge.test.ts`
- Modify: `desktop/src/main/native-runtime/manager.ts`
- Modify: `native_apps/crates/runtime-sdk/src/lib.rs`

**Interfaces:**
- `PluginThemeDescriptor` includes `mode`, `tokensVersion`, and a token payload or validated token snapshot identifier.
- Theme updates are runtime events; initial theme is included in the successful ready transition.
- On incompatible token major version, host reports a structured error and does not show the native window.

- [ ] Add tests for light/dark payload, version mismatch, missing token, and theme update delivery to reconnecting runtimes.
- [ ] Keep current Web plugin theme API backward compatible by retaining `mode` and version fields.
- [ ] Verify web plugin theme tests, native SDK tests, and focused typecheck.

**Stage Gate:** CSS and Rust outputs regenerate cleanly; all existing Web token/component tests pass; native runtime rejects incompatible token major versions.

### Task 2.4: Define reusable component contracts and migration matrix

**Files:**
- Create: `packages/ui-core/native-components/component-contract.schema.json`
- Create: `packages/ui-core/native-components/component-matrix.json`
- Create: `packages/ui-core/native-components/fixtures/button.json`
- Create: `packages/ui-core/native-components/fixtures/input.json`
- Create: `packages/ui-core/native-components/fixtures/menu.json`
- Create: `packages/ui-core/native-components/fixtures/dialog.json`
- Create: `packages/ui-core/native-components/fixtures/select.json`
- Create: `packages/ui-core/native-components/fixtures/tabs.json`
- Create: `packages/ui-core/native-components/fixtures/form-controls.json`
- Create: `packages/ui-core/native-components/README.md`
- Create: `native_apps/crates/native-ui-contract/Cargo.toml`
- Create: `native_apps/crates/native-ui-contract/src/lib.rs`
- Create: `native_apps/crates/native-ui-contract/src/fixture.rs`
- Test: `packages/ui-core/tests/native-component-contract.test.ts`
- Test: `native_apps/crates/native-ui-contract/src/lib.rs`

**Interfaces:**
- `ComponentContract` contains `id`, `version`, `props`, `states`, `events`, `keyboard`, `focus`, `accessibility`, `tokens`, and `fixtures`.
- `ComponentFixture` contains initial props/state, ordered user actions, expected emitted events, and expected accessibility state.
- P0 IDs are `text`, `button`, `icon-button`, `card`, `panel-header`, `input`, `checkbox`, `switch`, `tabs`, `menu`, `menu-item`, `tooltip`, `dialog`, `select`, and `setting-row`.
- P1 IDs are `textarea`, `radio`, `slider-field`, `tag-chip`, `color-picker`, `date-picker`, and `time-picker`.

- [ ] Read the existing `gt-*.contract.ts`, component CSS, and focused tests before writing each contract; preserve established prop/event names where they are public behavior.
- [ ] Define normal, hover, pressed, focused, disabled, checked, selected, expanded, loading, validation-error, and keyboard-navigation cases only where the component supports them.
- [ ] Define button activation, tab order, escape/enter behavior, menu dismissal, input composition/IME, select navigation, and dialog focus restoration explicitly.
- [ ] Add one JSON fixture per P0 component and at least one negative/disabled case for every interactive component.
- [ ] Generate the Rust contract mirror and validate that TypeScript and Rust fixture IDs/events match exactly.
- [ ] Run Web Component contract tests and Rust contract tests before any native implementation is accepted.

### Task 2.5: Add cross-framework fixture runner and component visual baseline

**Files:**
- Create: `packages/ui-core/scripts/run-native-component-fixtures.mjs`
- Create: `native_apps/crates/native-ui-contract/src/runner.rs`
- Create: `native_apps/crates/native-ui-contract/tests/fixture_parity.rs`
- Create: `docs/superpowers/verification/2026-12-04-native-component-baseline.md`
- Modify: `packages/ui-core/package.json`
- Modify: root `package.json`

**Interfaces:**
- Every kit exposes a test adapter that accepts a fixture ID and returns emitted events, final semantic state, focus target, and an optional screenshot path.
- The adapter does not expose framework internals to the fixture runner; it reports the shared contract result.

- [ ] Add fixture-runner commands for `web`, `slint`, `gpui`, and `wgpu`; unavailable backends must report `unavailable` with a reason rather than pass silently.
- [ ] Compare event order, final state, focus target, and accessibility fields across available backends.
- [ ] Capture baseline screenshots for P0 components in light/dark themes at 100%, 125%, and 150% DPI where the platform supports it.
- [ ] Record known rendering differences from font rasterization separately from semantic/state failures.
- [ ] Add `pnpm run native-components:test` and `pnpm run native-components:baseline` scripts without changing existing `ui-core` build commands.

**Stage Gate:** A component cannot be marked migrated until its contract fixtures pass for Web plus every claimed Rust backend. A screenshot-only implementation without event/focus/keyboard coverage is incomplete.

## Stage 3: Slint Host and Long-Lived Lyrics Widget

**Outcome:** One trusted built-in lyrics plugin displays normalized playback state and timed lyrics in a persistent Slint window.

### Task 3.1: Define playback contract and host service boundary

**Files:**
- Create: `desktop/src/contracts/playback.ts`
- Create: `desktop/src/main/media/playback_service.ts`
- Create: `desktop/src/main/media/playback_service.test.ts`
- Modify: `desktop/src/main/media/ipc.ts`
- Modify: `desktop/src/main/plugin-host/host_services.ts`
- Modify: `desktop/src/main/plugin-host/ipc.ts`
- Modify: `desktop/src/contracts/plugin_host.ts`

**Interfaces:**
- `PlaybackState`: `{ mediaId, title, artist, album, playing, positionMs, durationMs, updatedAt, sequence }`.
- Host API: `media.playback.getCurrent()` and `media.playback.onChanged(listener)` require `system.media.read`.
- Playback service owns platform adapters; plugins never poll the operating system directly.

- [ ] Add tests for empty state, metadata changes, sequence monotonicity, listener cleanup, and snapshot-on-reconnect.
- [ ] Audit existing media APIs to avoid a second system-media service; add only the missing adapter boundary.
- [ ] Implement Windows adapter only if supported by the approved Stage 0 matrix; keep other OS adapters explicitly unavailable until implemented.
- [ ] Register events through CapabilityRouter and prove disabling the consumer removes its listener.
- [ ] Run focused media/plugin tests and desktop typecheck.

### Task 3.2: Implement the Slint common component kit

**Files:**
- Create: `native_apps/crates/native-ui-kit-slint/Cargo.toml`
- Create: `native_apps/crates/native-ui-kit-slint/src/lib.rs`
- Create: `native_apps/crates/native-ui-kit-slint/src/button.rs`
- Create: `native_apps/crates/native-ui-kit-slint/src/form.rs`
- Create: `native_apps/crates/native-ui-kit-slint/src/navigation.rs`
- Create: `native_apps/crates/native-ui-kit-slint/src/overlay.rs`
- Create: `native_apps/crates/native-ui-kit-slint/ui/button.slint`
- Create: `native_apps/crates/native-ui-kit-slint/ui/form.slint`
- Create: `native_apps/crates/native-ui-kit-slint/ui/navigation.slint`
- Create: `native_apps/crates/native-ui-kit-slint/ui/overlay.slint`
- Create: `native_apps/crates/native-ui-kit-slint/tests/component_fixtures.rs`
- Modify: `native_apps/Cargo.toml`

**Interfaces:**
- Public constructors/factories are named by stable component ID and accept generated `ui-tokens` plus the typed contract props.
- Components emit the contract event names and expose semantic state to the fixture runner.
- Slint implementation owns only rendering and framework event translation; host commands remain outside the kit.

- [ ] Implement every P0 component in the Slint kit, including disabled/focused/selected/expanded states and keyboard semantics from the fixtures.
- [ ] Implement focus restoration for dialogs, outside-click/escape dismissal for menus and dialogs, and validation state for form controls.
- [ ] Apply generated tokens and icon assets; do not copy CSS values into `.slint` files.
- [ ] Add fixture tests for every P0 component and run the shared fixture runner against the Slint adapter.
- [ ] Capture light/dark component screenshots and compare against the Web baseline with documented rasterization tolerance.
- [ ] Run `cargo test --manifest-path native_apps/Cargo.toml -p guyantools-native-ui-kit-slint`.

### Task 3.3: Add Slint lyrics widget backend

**Files:**
- Create: `native_apps/apps/slint-host/Cargo.toml`
- Create: `native_apps/apps/slint-host/src/main.rs`
- Create: `native_apps/apps/slint-host/src/window_registry.rs`
- Create: `native_apps/apps/slint-host/ui/lyrics.slint`
- Create: `native_apps/apps/slint-host/tests/lyrics_state.rs`
- Modify: `native_apps/Cargo.toml`
- Modify: native packaging configuration discovered in Stage 0

**Interfaces:**
- Widget accepts `playback.snapshot`, `playback.changed`, `lyrics.replace`, `lyrics.seek`, `theme.changed`, `window.show`, and `window.hide`.
- Lyrics data consists of ordered `{ startMs, endMs, text }` lines and a stable media ID.
- Widget emits only user intents such as `window.close`, `lyrics.seek-requested`, and `settings.open-requested`; host validates each command.

- [ ] Add Rust tests for current-line selection at boundaries, no lyrics, track change, backward seek, and late event sequence.
- [ ] Implement local state interpolation between host position updates; do not send per-frame IPC updates.
- [ ] Implement transparent/frameless/always-on-top behavior only where the Stage 0 backend matrix confirms it.
- [ ] Add saved bounds and show/hide behavior through host window policy; reject plugin-supplied arbitrary window flags.
- [ ] Add a built-in signed manifest fixture with only `ui.native-window`, `system.media.read`, and `storage.self` permissions.
- [ ] Run Rust tests, Windows package smoke test, and Linux smoke test if the Stage 0 Linux target is available.

### Task 3.4: Integrate lyrics plugin lifecycle and validate idle behavior

**Files:**
- Create: `desktop/resources/native-plugins/lyrics/manifest.json`
- Create: `desktop/src/main/native-runtime/builtin_manifest.test.ts`
- Modify: `desktop/src/main/plugin-host/index.ts`
- Modify: `desktop/src/main/native-runtime/manager.ts`
- Create: `docs/superpowers/verification/2026-12-04-native-lyrics-runtime.md`

- [ ] Add manifest parsing tests for allowed backend, declared windows, relative executable path, permissions, and rejection of `../` or absolute paths.
- [ ] Launch Slint host only after playback capability approval and successful protocol/theme handshake.
- [ ] Verify events reach the right plugin runtime and never another plugin's widget.
- [ ] Measure cold start, warm show-to-visible, playback event-to-highlight delay, idle CPU, working set/private bytes, and clean shutdown over a one-hour run.
- [ ] Record sample count, OS/session type, display scale, hardware, build mode, p50/p95, and limitations.
- [ ] Verify disable/uninstall removes window, process, endpoint, playback subscription, and saved session credentials.

**Stage Gate:** Lyrics work on each claimed target OS, remains synchronized after reconnect/seek/track change, does not poll while idle, and leaves no owned resources after disable.

## Stage 4: winit/wgpu Screenshot and Selection Overlay

**Outcome:** An optional native overlay can be evaluated against the current Electron screenshot window without regressing the existing fallback.

### Task 4.1: Add native overlay application and runtime SDK integration

**Files:**
- Create: `native_apps/crates/native-ui-kit-wgpu/Cargo.toml`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/lib.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/widget.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/text.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/focus.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/src/accessibility.rs`
- Create: `native_apps/crates/native-ui-kit-wgpu/tests/component_fixtures.rs`
- Create: `native_apps/apps/wgpu-overlay/Cargo.toml`
- Create: `native_apps/apps/wgpu-overlay/src/main.rs`
- Create: `native_apps/apps/wgpu-overlay/src/overlay.rs`
- Create: `native_apps/apps/wgpu-overlay/src/input.rs`
- Create: `native_apps/apps/wgpu-overlay/src/render.rs`
- Create: `native_apps/apps/wgpu-overlay/tests/selection_geometry.rs`
- Modify: `native_apps/Cargo.toml`

**Interfaces:**
- Input state arrives as a typed initial capture request and display layout; user output is a selected physical-pixel rectangle plus cancel/confirm intent.
- Overlay requests capture bytes/frames only from an approved host capability; it does not load arbitrary paths or call Electron APIs.
- If frame sharing is not yet implemented, use a bounded native capture request/response and do not route full-screen base64 through renderer IPC.

- [ ] Write geometry tests for multi-monitor negative origins, mixed DPI scale, edge clamping, zero-area selection, and coordinate conversion.
- [ ] Implement every P0 component in `native-ui-kit-wgpu`; reuse the same component IDs/contracts as the Slint kit. The overlay may use only a subset, but the kit itself must cover the complete P0 matrix.
- [ ] Implement deterministic hit testing, focus traversal, keyboard activation, text selection/IME composition, escape dismissal, and semantic accessibility output for the components used in this overlay.
- [ ] Run every applicable shared component fixture against the wgpu kit; do not mark the backend supported if its input/text/accessibility adapter cannot pass.
- [ ] Implement winit window creation and wgpu surface initialization behind a backend adapter selected by Stage 0 results.
- [ ] Draw backdrop, selection rectangle, handles, dimensions, and minimal toolbar using generated tokens.
- [ ] Route confirm/cancel through the runtime protocol and validate selection bounds in the host before capture.
- [ ] Add accessibility/keyboard path for selection, confirm, cancel, and display changes.
- [ ] Run window/input tests plus Windows and selected Linux manual smoke cases.

### Task 4.2: Add opt-in host selection and performance comparison

**Files:**
- Modify: `desktop/src/main/screenshot/window.ts`
- Modify: `desktop/src/main/screenshot/ipc.ts`
- Modify: `desktop/src/contracts/screenshot.ts`
- Modify: `desktop/src/main/native-runtime/manager.ts`
- Modify: `desktop/src/windows/screenshot/App.vue` only if needed to keep the fallback contract aligned
- Modify: `docs/superpowers/benchmarks/2026-12-04-screenshot-capture-native-comparison.md`
- Create: `docs/superpowers/verification/2026-12-04-native-overlay-comparison.md`

- [ ] Read and preserve current screenshot-related worktree diffs before modifying integration files.
- [ ] Add a feature flag that selects native overlay or current Electron overlay; keep Electron as default until the gate passes.
- [ ] Reuse only the existing verified native capture API; document separately whether it returns per-request region capture or persistent frames.
- [ ] Keep annotation/editor flow in Electron in this phase; native overlay returns a validated capture result to the established flow.
- [ ] Measure same-machine cold/warm shortcut-to-first-frame, cancel latency, select-to-capture completion, memory delta, and crash fallback for both implementations.
- [ ] Test startup failure, renderer/native process crash, monitor topology change, DPI change, and native capture unavailable fallback.
- [ ] Enable native overlay by default only if it passes functional parity and improves the selected target metrics without unacceptable memory or accessibility regression.

**Stage Gate:** Native overlay is optional, recoverable, visually token-aligned, tested on every claimed platform, and compared with the Electron baseline under a repeatable protocol.

## Stage 5: GPUI Candidate Backend and Component Kit Evaluation

**Outcome:** GPUI receives the same reusable P0 component kit for evaluation. The stage decides whether that kit and backend enter product manifests; a single demo window is not sufficient evidence of a supported backend.

### Task 5.1: Implement a protocol-only GPUI sample

**Files:**
- Create: `native_apps/prototypes/gpui-runtime/Cargo.toml`
- Create: `native_apps/prototypes/gpui-runtime/src/main.rs`
- Create: `native_apps/prototypes/gpui-runtime/src/theme_adapter.rs`
- Create: `native_apps/crates/native-ui-kit-gpui/Cargo.toml`
- Create: `native_apps/crates/native-ui-kit-gpui/src/lib.rs`
- Create: `native_apps/crates/native-ui-kit-gpui/src/controls.rs`
- Create: `native_apps/crates/native-ui-kit-gpui/src/overlays.rs`
- Create: `native_apps/crates/native-ui-kit-gpui/tests/component_fixtures.rs`
- Create: `docs/superpowers/verification/2026-12-04-gpui-evaluation.md`

- [ ] Implement one small status/control window using runtime SDK and generated tokens; do not implement product UI.
- [ ] Implement every P0 component in `native-ui-kit-gpui` and pass the shared props/state/event/focus/keyboard/accessibility fixtures.
- [ ] Build and run on Windows and selected Linux target with the same protocol fixture as Slint/wgpu.
- [ ] Record build reproducibility, binary/dependency size, startup, idle memory/CPU, accessibility, window behavior, token fidelity, and maintenance/upgrade risks.
- [ ] Compare against Slint and wgpu using the same hardware/build/sample procedure.
- [ ] Mark GPUI supported only if it offers a distinct required capability, its full P0 kit passes on claimed platforms, and it passes all release-platform gates; otherwise preserve the completed component evaluation and remove GPUI from production build targets without removing the stable Slint/wgpu kits.

## Stage 6: Security, Packaging, and Release Readiness

**Outcome:** Native runtimes can be distributed, updated, diagnosed, and safely disabled on each supported OS.

### Task 6.1: Harden binary resolution, signing, and permissions

**Files:**
- Modify: `desktop/src/main/plugin-host/manifest_resolver.ts`
- Modify: `desktop/src/main/plugin-host/manifest_resolver.test.ts`
- Modify: `desktop/src/main/plugin-host/index.ts`
- Modify: `desktop/src/main/native-runtime/supervisor.ts`
- Modify: `desktop/scripts/verify-plugin-platform.cjs`
- Modify: `docs/superpowers/specs/2026-12-04-rust-native-ui-runtime-design.md`

- [ ] Reject native runtime manifests for `sandboxed` plugins and any unsigned/unapproved native binary.
- [ ] Resolve binaries beneath the canonical plugin install root; reject traversal, symlink escape, missing target platform, wrong architecture, and hash mismatch.
- [ ] Ensure capability approval is scoped to plugin ID and runtime generation and revoked on every cleanup path.
- [ ] Add runtime quotas for message rate, pending requests, window count, restart count, and startup duration.
- [ ] Ensure secrets/session tokens never enter command line arguments, persistent logs, or crash reports.
- [ ] Add adversarial tests for path traversal, forged plugin ID, stale token, oversized message, command namespace collision, and repeated crash.

### Task 6.2: Package and verify per-platform artifacts

**Files:**
- Modify: `desktop/forge.config.ts` or the packaging configuration confirmed in Stage 0
- Modify: `desktop/package.json`
- Modify: root `package.json`
- Create: `scripts/sync-native-ui-artifacts.cjs`
- Create: `docs/superpowers/verification/2026-12-04-native-ui-release-matrix.md`

- [ ] Add deterministic artifact staging for the correct OS/architecture and verify the manifest hash after staging.
- [ ] Add package validation that fails if a declared native plugin binary is missing or has the wrong platform suffix/architecture.
- [ ] Build Windows installer/package and selected Linux package in clean environments.
- [ ] Test upgrade, downgrade/rollback, disable, uninstall, app quit, tray-resident mode, and orphan-process cleanup.
- [ ] Record code-signing/notarization status per platform; do not claim signed or release-ready artifacts without produced-package verification.

### Task 6.3: Run release matrix and close documentation

**Files:**
- Create: `docs/superpowers/verification/2026-12-04-native-ui-release-matrix.md`
- Modify: relevant `docs/desktop/` runtime/plugin documentation identified during implementation
- Modify: `docs/superpowers/specs/2026-12-04-rust-native-ui-runtime-design.md`

- [ ] Run protocol, lifecycle, permission, token-generation, Rust backend, desktop typecheck/lint, plugin verifier, and package smoke tests.
- [ ] Run the shared component fixture suite for Web, Slint, wgpu, and GPUI where accepted; report per-backend unavailable cases explicitly.
- [ ] Run real Windows and Linux checks for transparent/frameless/topmost/input behavior, DPI, multi-monitor, media events, and shutdown.
- [ ] Run long-lived lyrics stability test and screenshot-overlay repeated-open/crash-fallback test.
- [ ] Publish measured p50/p95 and sample counts; list failed, skipped, and platform-unavailable tests separately.
- [ ] Update implementation status in docs so planned, implemented, and runtime-verified capabilities are clearly distinguished.

## Cross-Stage Verification Commands

Run the narrow command set relevant to each stage, then run the release set at Stage 6:

```powershell
pnpm --dir desktop exec vitest run src/main/native-runtime
pnpm --dir desktop run typecheck
pnpm --dir desktop run verify:plugin-platform
pnpm --dir packages/ui-core run test
pnpm --dir packages/ui-core run build
pnpm run tokens:check
pnpm run native-components:test
cargo test --manifest-path native_apps/Cargo.toml
```

The exact Linux window-manager and packaging commands are selected and recorded at Stage 0. A successful Rust compile does not prove native window behavior. Do not run a blanket `native:clean` when the worktree contains user-owned native artifacts or in-progress screenshot changes.

## Completion Criteria

- PluginHost can securely manage native runtime processes with deterministic, idempotent cleanup.
- Web and Rust UI render from the same versioned JSON token source.
- Common P0 Web Components have reusable Rust implementations for every supported Rust UI backend, and contract/interaction fixtures pass across those implementations.
- Slint lyrics window is stable and uses host-routed playback events on every claimed OS.
- wgpu overlay is opt-in or enabled only after parity and performance gates; Electron fallback remains available.
- GPUI has an explicit accept/reject decision based on recorded evidence.
- Native plugin binary trust, signing/hash, permissions, packaging, crash recovery, and platform limitations are documented and tested.
