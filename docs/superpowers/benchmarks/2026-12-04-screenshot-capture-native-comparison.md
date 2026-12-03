# Screenshot Capture Native Comparison

Date: 2026-12-04
Branch: `codex/0.1.x-dev`
Implementation commit base: `cf022b4` plus native capture worktree changes

## Implementation delivered

- Added `multi_platform_core::screenshot::native_capture`.
- Added a Windows Win32 GDI capture path using `GetDC`, `CreateDIBSection`, `BitBlt`, and native PNG encoding.
- Exposed `captureScreenshotRegionNative(x, y, width, height, scaleFactor)` through napi-rs and `@guyantools/core`.
- Removed full-resolution `desktopCapturer` screen capture from the screenshot-open path.
- Kept Electron `desktopCapturer` only as an explicit fallback when native capture is unavailable or fails.
- Deferred approximate window enumeration until the user moves the pointer in the selection overlay.
- Started screenshot-window prewarming at the beginning of Electron ready handling instead of after database/config initialization.
- Kept the existing overlay, annotation, theme, selection resizing, and two-decimal dimension behavior.

This is the native Win32 first phase of the proposed native-capture architecture. It is not yet a persistent DXGI/WGC frame pool: each completed selection performs a native region capture. The upper IPC and UI boundary is intentionally ready for a later persistent frame service.

## Measurement protocol

- GuYanTools was started through the project terminal with CDP at `127.0.0.1:9227`.
- Open latency was measured from the main renderer's `screenshotApi.startCapture()` call until the screenshot renderer reported `visibilityState === 'visible'`.
- Each warm sample closed the overlay before the next sample.
- Native backend microbenchmarks called the generated `@guyantools/core` binding directly.
- Application-level region samples used the screenshot renderer IPC path and preserved the overlay-free capture behavior.

## Before and after

| Metric | Before | Native path after | Interpretation |
|---|---:|---:|---|
| First meaningful open after restart | 1069 ms CDP | not repeated as a cold sample | baseline had one cold/warm ambiguous sample |
| Main-process open sample | 604–1058 ms | 12–34 ms observed at renderer visibility | native/open hot path removed the measured multi-hundred-ms wait |
| Warm close/reopen samples | not available as a valid 10-sample set | 10 samples: 12, 18, 22, 23, 23, 24, 25, 27, 27, 34 ms | post-change median approximately 23 ms |
| Native capture backend only, 600x400 DIP region | not applicable | 64.3–79.0 ms | Win32 capture + PNG through N-API, direct binding measurement |
| Application region capture, overlay hidden/restored | old Electron crop path not isolated | 265–305 ms in final six-sample set | includes IPC, 16 ms hide settle, native capture, PNG, and window restore |
| WGC capture error during open | present: `Failed to start capture: -2147024809` | not observed in the native-open samples | Electron full-screen screen-source call removed from open path |

## Memory snapshots

These are snapshots, not leak measurements.

| Metric | Before | After |
|---|---:|---:|
| Main renderer JS heap | 27.9 MB | 28.6 MB |
| Screenshot renderer JS heap | 6.1 MB | 7.6 MB |
| Main renderer DOM nodes | 10,273 | 10,303 |
| Screenshot renderer DOM nodes | 98 | 98 |
| All Electron processes working set | not recorded in the baseline CDP sample | 959.6 MB at post-test snapshot |
| All Electron processes private bytes | not recorded in the baseline CDP sample | 1091.7 MB at post-test snapshot |

The process totals include GPU, utility, main, renderer, plugin, and worker processes. They should not be used as a screenshot-only memory delta.

## Conclusions

1. The original user-visible delay was dominated by the Electron screenshot-window/open path and its interaction with the full-resolution `desktopCapturer` path. Moving screen capture out of that path reduced observed open latency from hundreds of milliseconds to tens of milliseconds.
2. The native Win32 capture backend is materially faster than the old full-screen desktop source path for the backend call itself and avoids the logged WGC error during overlay opening.
3. Correct overlay-free editing still costs roughly 265–305 ms at application level. The remaining cost is after selection, not click-to-overlay. It includes the screenshot-window visibility transition, N-API/PNG transfer, and renderer update.
4. A later DXGI/WGC persistent frame service can reduce the post-selection cost further by keeping a frame in native memory and cropping without a new `BitBlt`/PNG capture. That work is separate from the verified click-to-overlay fix and has not been claimed as implemented here.

## Verification

- Rust native crop-coordinate tests: passed, 2 tests.
- Desktop screenshot behavior tests: passed, 8 tests.
- Native addon debug build and desktop artifact sync: passed.
- Direct native binding smoke test: returned valid PNG signature and non-empty bytes.
- Desktop typecheck: passed.
- Changed-file ESLint: passed.
- Main/preload/renderer build: passed after the final IPC timing adjustment.