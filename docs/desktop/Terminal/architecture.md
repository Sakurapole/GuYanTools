# Desktop Terminal Architecture

## Overview

The desktop terminal feature is split into four layers:

1. Rust core in `multi_platform_core`
2. Electron main process
3. Electron preload bridge
4. Vue renderer with xterm.js

## Layering

### Rust Core

Files:

- `multi_platform_core/src/terminal/mod.rs`
- `multi_platform_core/src/bindings/napi.rs`

Responsibilities:

- detect shell profiles per platform
- create and manage PTY sessions with `portable-pty`
- keep session registry in memory
- stream PTY output
- emit `data`, `state`, `exit`, `error` events
- handle `write`, `resize`, `kill`, `attach`

The Rust side exports `JsTerminalHost` over NAPI. Events are serialized as JSON strings and pushed through a single threadsafe callback sink.

### Electron Main

Files:

- `desktop/src/main/terminal_host.ts`
- `desktop/src/main/terminal_ipc.ts`

Responsibilities:

- hold a singleton `JsTerminalHost`
- register the Rust event sink once
- expose terminal IPC handlers to renderer
- create detached popup windows
- bridge clipboard read/write

### Preload

File:

- `desktop/src/preload.ts`

Responsibility:

- expose `window.terminalApi`
- keep renderer isolated from Electron and NAPI details

### Renderer

Files:

- `desktop/src/windows/main/pages/Terminal/TerminalPage.vue`
- `desktop/src/windows/main/pages/Terminal/TerminalViewport.vue`
- `desktop/src/windows/main/pages/Terminal/TerminalToolbar.vue`
- `desktop/src/windows/main/pages/Terminal/TerminalSearchPanel.vue`
- `desktop/src/windows/main/pages/Terminal/TerminalCardCover.vue`
- `desktop/src/windows/main/pages/Terminal/useTerminalCards.ts`
- `desktop/src/windows/main/pages/Terminal/terminal-card-layout.ts`
- `desktop/src/windows/main/stores/terminal_store.ts`

Responsibilities:

- render terminal sessions with xterm.js
- manage active sessions, classic pane layouts and the card canvas
- handle search, clear, renderer mode switching
- translate right-click behavior into copy/paste actions
- send resize info including pixel dimensions

### Card canvas

The terminal page keeps one keyed viewport per visible session. In card mode the title bar handles expansion and dragging, and edge handles resize the card. The body stays interactive so xterm receives input, selections and wheel events directly. Pointer and keyboard focus update the active session independently of expansion. Expanding a card makes its siblings inert. Returning restores input to the same session on the canvas. Resize notifications for the animated viewport are coalesced before updating the PTY.

The canvas uses the same pan physics and nearest-free-position search as the home and settings surfaces. It places the current edit first, then manual anchors and finally automatic slots. Automatic tiles that would move beyond the top or sides flow down their original column. Release commits the manual geometry. A cancelled gesture discards the preview. Session geometry follows SSH reconnect replacements and is removed when a session leaves the workspace.

## Event Flow

1. Renderer calls `window.terminalApi.createSession(...)`.
2. Electron main forwards the request to `JsTerminalHost`.
3. Rust creates a PTY, spawns the shell, stores session metadata, and emits a `state` event.
4. Rust reader thread emits `data` events as PTY output arrives.
5. Main process receives the JSON payload and forwards it through `terminal:event`.
6. Renderer store updates buffers and session state.
7. `TerminalViewport` writes incremental output into xterm.

A new local shell may send its first cursor-position query before its card mounts. The terminal store marks that session for one live initial write. A remount or reattachment replays historical output with responses suppressed.

## Attach / Detach Lifecycle

- Main view target is `main`.
- Detached windows use a unique `popup:<sessionId>:<timestamp>` target.
- Detaching updates the session attachment target in Rust and opens a popup route.
- Closing a popup calls `closeDetachedView`, which rebinds the session to `main` if the popup still owns it.

## Configuration Model

Terminal settings live in `AppConfig.features.terminal`:

- `defaultProfileId`
- `defaultCwd`
- `env`
- `localProfiles` and `systemProfileOverrides`
- per-profile `cwd`, icon, font family/size/weight, background color/image, and local `admin` flag
- `rendererMode`
- `viewMode` selects `cards` or `classic` independently of the six classic `layoutMode` values.
- `profileCardPlacements` retains launcher geometry keyed by `profile:local:<id>` or `profile:ssh:<id>`. Live session IDs and preview contents stay out of the saved configuration.
- `enableSixel`
- `detachToWindowByDefault`

This config is normalized by `app_config_manager` and consumed by both settings UI and terminal UI.

## Elevated Windows Sessions

Profiles with `admin=true` use `guyantools_terminal_broker.exe` on Windows. Electron creates a random named pipe and one-time token, requests UAC elevation, and routes the broker PTY through the same session/event/write/resize/kill interface. UAC cancellation or a missing broker is reported as an error; the session is not silently downgraded to a normal shell.

SSH terminal metadata is persisted in `ssh_profiles.terminal_config_json`; after connect and automatic reconnect, the configured remote cwd is applied through the SSH write path.
## Current Constraints

- Sessions are not persisted across app restarts.
- Rust emits raw PTY bytes as UTF-8 lossy strings.
- Event delivery is currently broadcast to renderer windows; filtering is done by session usage on the renderer side.
- Interactive Windows shells may emit terminal capability queries during startup; xterm handles those in the actual app flow.
