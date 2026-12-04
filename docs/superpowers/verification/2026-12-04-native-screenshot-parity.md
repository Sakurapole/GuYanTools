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

## Known Gaps

- The nine annotation tool buttons and history controls are now present in the native editor contract/UI, but actual pointer drawing, annotation compositing and selection handles still need to be wired before claiming visual parity with the Electron editor.
- Window-mode selection currently exposes the display topology to the native process but still uses the region selection path; exact native window bounds need a Windows `EnumWindows` bridge.
- Native process crash, topology-change, DPI-change, and performance benchmark evidence is not yet recorded.
- The native binary is built locally by `desktop/scripts/build-native-screenshot.cjs`; the generated `bin/` directory is intentionally ignored and is not a checked-in binary.

## Windows Verification Commands

```powershell
$env:CARGO_HOME = Join-Path $env:TEMP 'guyantools-cargo-direct'
cargo.exe test --manifest-path native_apps/crates/native-screenshot-contract/Cargo.toml --offline
cargo.exe check --manifest-path native_apps/apps/screenshot-native/Cargo.toml --offline
pnpm --dir desktop run typecheck
pnpm --dir desktop run build:native-screenshot:debug
```
