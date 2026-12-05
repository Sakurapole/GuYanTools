# Native Screenshot Parity

Date: 2026-12-05
Scope: Windows-first Stage 2 implementation, Electron integration checkpoint

## Implemented In This Slice

- Fixed host-owned identity `guyantools.screenshot-native`; marketplace and ordinary local plugin records cannot satisfy native registration.
- Slint native process with the existing runtime SDK handshake and Windows-first frameless/transparent/always-on-top window policy.
- Host-created screenshot session with display logical/physical bounds, scale factor, negative-origin-safe clamping, temporary asset directory and 64 MiB asset contract limit.
- Native region capture through the existing Rust Windows capture backend, with the captured PNG kept as a host-owned asset reference rather than a native control-channel payload.
- Native UI region/window/fullscreen selection, captured-image editor state, a Slint toolbar exposing the shared select tool and nine annotation tools plus undo/redo/reset commands, clipboard/file/pin/knowledge/AI output commands, cancel, retry and complete lifecycle events.
- Local heuristic screenshot block recognition routes through the host. AI-vision and PaddleOCR OCR provider modes remain typed unavailable paths.
- The main-window screenshot button now prefers the host-owned Rust native runtime through `screenshot:start-capture`; native startup failures fall back to the existing Electron overlay. Keyboard shortcut callers keep the existing opt-in behavior unless `GUYANTOOLS_NATIVE_SCREENSHOT=1`.
- Native pointer input now records nine tool types in image-pixel coordinates, uses `AnnotationHistory` for undo/redo/reset, and sends annotation snapshots with output/completion requests.
- Annotation previews are composited by the host into the session asset directory and returned as scoped file references; the native process does not send image bytes over the control channel.
- Window-mode confirmation now initializes the same logical selection state used by region confirmation.
- Windows N-API window enumeration now supplies HWND, title, process name and physical bounds; Electron capture sources are matched to exact bounds and converted to DIP coordinates.
- Native capture calls now convert Electron logical rectangles with `screen.dipToScreenPoint` before entering the Windows GDI path, so negative-origin and mixed-DPI displays use physical pixel coordinates consistently.
- Native screenshot startup now waits for the authenticated session bootstrap before creating the Slint window, then applies the selected display's physical bounds before `run()`; a default `1280x720` window is no longer shown during startup.
- The Rust runtime SDK now ignores unrelated asynchronous event frames while waiting for a matching request response. A Windows trace showed `theme.changed` arriving before the session response; the old SDK mislabeled this response-order race as `native runtime handshake rejected`, although identity authentication had succeeded.
- Native editor now supports text input, a select tool, topmost annotation hit testing, visible selection handles and drag movement, plus output retry. Resize handles are visual only; resizing is not implemented.
- Region mode now submits the capture immediately on a valid pointer release; window and fullscreen modes retain explicit confirmation. The background pointer layer is below the toolbar controls so confirm/cancel buttons receive clicks.
- The native screenshot window uses the Slint/winit Windows `skip_taskbar` attribute and is excluded from the task switcher/taskbar window list.
- Native core artifacts export `listVisibleWindowsNative`; the debug N-API module was rebuilt and exercised directly on Windows.
- Electron main, preload and renderer bundles build with the native opt-in path, and Forge startup completed with the database and main window initialized.

## Known Gaps

- AI output uses renderer-owned default assistant/provider/model selection, creates or reuses an AI conversation, and submits the screenshot attachment through the existing `aiChatStore.sendMessage` boundary. Models without vision capability are rejected with a typed renderer error. AI vision and PaddleOCR screenshot OCR modes remain unavailable.
- Native process crash, topology-change, DPI-change, and performance benchmark evidence is not yet recorded.
- Full pointer-by-pointer Windows parity has not been manually verified; native remains opt-in and Electron remains the default.
- The native binary is built locally by `desktop/scripts/build-native-screenshot.cjs`; the generated `bin/` directory is intentionally ignored and is not a checked-in binary.

## Windows Verification Commands

```powershell
$env:CARGO_HOME = Join-Path $env:TEMP 'guyantools-cargo-direct'
cargo.exe test --manifest-path native_apps/crates/native-screenshot-contract/Cargo.toml --offline
cargo.exe check --manifest-path native_apps/apps/screenshot-native/Cargo.toml --offline
pnpm --dir desktop run typecheck
pnpm --dir desktop run build:native-screenshot:debug
```

## Verification Run

Windows verification on 2026-12-05:

- Native screenshot debug executable built and synced to the ignored resource `bin/` directory.
- Rust `fmt --check`, app `check`, app tests (3), and contract tests (6) passed using Windows-only Cargo caches.
- Desktop typecheck, focused ESLint, main/preload/renderer production bundles passed.
- Focused screenshot, native plugin registration, native runtime, and screenshot contract tests passed: 10 files, 39 tests.
- `git diff --check` passed.
- The native window was started through Electron and reached runtime `ready`; automated pointer-by-pointer screenshot workflow was not performed. Full desktop build, performance measurements, topology/DPI/crash drills, and remaining parity items above remain unverified.
- `listVisibleWindowsNative()` was loaded from the rebuilt `@guyantools/core` Windows `.node` artifact and returned live HWND records from the desktop session.
- Forge development startup with `GUYANTOOLS_NATIVE_SCREENSHOT=1` completed Vite startup, main/preload build, Electron launch and database initialization.
- Without `GUYANTOOLS_NATIVE_SCREENSHOT`, a Windows CDP smoke clicked the main-window `.screenshot-capture__launcher` button and observed `{ accepted: true }`; the native runtime reached `ready` with a live PID. A direct `window.screenshotApi.startCapture({ mode: 'region', recognize: false })` call produced the same result.
- After rebuilding the Windows native binary, the same CDP click reached native `ready`; the live native HWND measured `X=0, Y=0, Width=2752, Height=1152`, matching the selected `DISPLAY1` bounds exactly. The response-order race reproduced as `expected id 1:1, got id (Event)` and was fixed by filtering asynchronous events in the SDK request loop.
- Native Rust UI tests now cover toolbar click routing versus the background selection drag, and the region-release mode decision; both pass on Windows.
- The first full native workspace build was blocked while an Electron process held the `.node` file; after stopping Forge, `pnpm run native:build:debug` completed and synced the rebuilt Windows N-API artifact.
- Electron DevTools Protocol smoke started `window.screenshotApi.startCapture({ mode: 'region', recognize: false })`; the host reported `guyantools.screenshot-native` generation 1 in `ready` state with a live native PID, then the runtime was stopped through the typed PluginHost API.
- The first smoke run exposed and confirmed the Slint platform failure; enabling the Slint `backend-winit` feature fixed it. The successful second smoke run used the rebuilt Winit-backed executable.
- `pnpm run native:build:debug` succeeded with the local Windows Cargo cache after the active Electron process was closed. The ordinary mirror-backed cargo fetch endpoint failed TLS handshakes; no WSL build or GUI validation was used.
