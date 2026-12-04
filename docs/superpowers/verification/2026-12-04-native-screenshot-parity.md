# Native Screenshot Parity

Date: 2026-12-04
Scope: Windows-first Stage 2 implementation in progress

## Implemented In This Slice

- Fixed host-owned identity `guyantools.screenshot-native`; marketplace and ordinary local plugin records cannot satisfy native registration.
- Slint native process with the existing runtime SDK handshake and Windows-first frameless/transparent/always-on-top window policy.
- Host-created screenshot session with display logical/physical bounds, scale factor, negative-origin-safe clamping, temporary asset directory and 64 MiB asset contract limit.
- Native region capture through the existing Rust Windows capture backend, with the captured PNG kept as a host-owned asset reference rather than a native control-channel payload.
- Native UI selection, fullscreen selection, captured-image editor state, a Slint toolbar exposing all nine shared annotation tools plus undo/redo/reset commands, clipboard/file/pin/knowledge/AI output commands, cancel and complete lifecycle events.
- Local heuristic OCR routed through the host; AI-vision and PaddleOCR modes return a typed unavailable warning until their host services are wired.
- Electron screenshot behavior remains the default unless `GUYANTOOLS_NATIVE_SCREENSHOT=1`; native startup failures fall back to the existing Electron overlay.
- Native pointer input now records nine tool types in image-pixel coordinates, uses `AnnotationHistory` for undo/redo/reset, and sends annotation snapshots with output/completion requests.
- Annotation previews are composited by the host into the session asset directory and returned as scoped file references; the native process does not send image bytes over the control channel.
- Window-mode confirmation now initializes the same logical selection state used by region confirmation.

## Known Gaps

- Text annotations currently use a fixed placeholder instead of an editor, and selection handles/hit testing are not implemented. Annotation previews refresh after a completed stroke/history operation rather than during pointer movement.
- Window enumeration still uses Electron `desktopCapturer` work-area approximations, so native window-mode selection is not yet exact.
- AI output now creates the existing renderer-side screenshot attachment, but does not submit a chat task. AI vision and PaddleOCR remain typed unavailable modes.
- Native process crash, topology-change, DPI-change, and performance benchmark evidence is not yet recorded.
- Full Windows interactive parity has not been manually verified; native remains opt-in and Electron remains the default.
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

Windows verification on 2026-12-04:

- Native screenshot debug executable built and synced to the ignored resource `bin/` directory.
- Rust `fmt --check`, app `check`, app tests (1), and contract tests (6) passed using the Windows Cargo cache.
- Desktop typecheck and focused ESLint passed.
- Focused screenshot, native plugin registration, native runtime, and screenshot contract tests passed: 8 files, 34 tests.
- `git diff --check` passed.
- The native window was not manually exercised. Full desktop build, performance measurements, topology/DPI/crash drills, and the outstanding parity items above remain unverified.
