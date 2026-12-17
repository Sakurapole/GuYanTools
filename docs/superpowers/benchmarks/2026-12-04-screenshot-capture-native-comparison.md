# Screenshot Capture Native Comparison

Date: 2026-12-04
Branch: `codex/0.1.x-dev`
Implementation commit base: `cf022b4` plus native capture worktree changes

## Implementation delivered

- Added `multi_platform_core::screenshot::native_capture`.
- Added a Windows Win32 GDI capture path using `GetDC`, `CreateDIBSection`, `BitBlt`, and native PNG encoding. One physical BGRA frame for the selected display is captured immediately before the overlay is shown, kept only for the current capture session, and cropped in native memory after selection. Application startup only prewarms the hidden renderer window; it does not cache an old display frame.
- Exposed `captureScreenshotFrameNative(x, y, width, height, scaleFactor)`, `clearScreenshotFrameNative()`, and `captureScreenshotRegionNative(..., allowFreshCapture?)` through napi-rs and `@guyantools/core`.
- Removed full-resolution `desktopCapturer` screen capture from the screenshot-open path.
- Kept Electron `desktopCapturer` only as an explicit fallback when native capture is unavailable or fails.
- Deferred approximate window enumeration until the user moves the pointer in the selection overlay.
- Started screenshot-window prewarming at the beginning of Electron ready handling instead of after database/config initialization.
- Kept the existing overlay, annotation, theme, selection resizing, and two-decimal dimension behavior.

This is a per-session native frame cache, not a continuously refreshed DXGI/WGC frame pool. The cached frame is a snapshot from the moment the overlay is opened; a fresh native region capture is reserved for cache-miss fallback. The upper IPC/UI boundary remains ready for a later DXGI/WGC frame pool.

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
| Main-process open sample | 604–1058 ms | final per-session frame run: 49–63 ms warm, 512 ms first cold sample | native/open hot path removed the steady-state multi-hundred-ms wait; first cold launch still includes renderer/process startup |
| Warm close/reopen samples | not available as a valid 10-sample set | final per-session frame run: 49, 49, 49, 52, 52, 53, 54, 59, 63 ms plus one 512 ms cold sample | warm steady-state is about 49–63 ms; the cold sample includes startup/prewarm variability |
| Native backend cold frame capture, selected display | not applicable | 23–44 ms | Win32 GDI full selected-display frame to native BGRA cache; measured in app logs |
| Native cached crop backend only, 600x400 DIP region | not applicable | 65–80 ms | Rust memory crop + PNG through N-API, direct binding measurement |
| Application cached-frame region capture, overlay remains visible | old Electron crop path not isolated | 113–130 ms in final six-sample set | includes renderer/main IPC, Rust cached crop, PNG encoding/transfer; no hide/show cycle |
| Application uncached native capture | not applicable | about 213–322 ms in measured earlier samples | full native capture after a fresh frame was requested; not the steady cached-frame path |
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
3. Cached-frame region capture measured 113–130 ms end-to-end with the overlay left visible. A forced fresh native capture remains materially slower (about 213–322 ms), so frame-cache misses are reported distinctly.
4. The native frame is a one-shot per-session snapshot captured after the user requests screenshot and before the overlay is shown. A future DXGI/WGC frame pool can refresh it continuously without capturing the overlay itself; that improvement is not part of this implementation.

## Verification

- Rust native crop-coordinate tests: passed, 2 tests.
- Desktop screenshot behavior tests: passed, 8 tests.
- Native addon debug build and desktop artifact sync: passed.
- Direct native binding smoke test: frame metadata reported a 3440 x 1440 frame for the current display; cached crop returned non-empty PNG bytes.
- Overlay-free cached frame result was compared with a fresh GDI region capture: cached crop is accepted only after bounds/origin/DPI checks; when the selected region is outside the cached display rect, the code uses the explicit fresh-capture fallback.
- Desktop typecheck: passed.
- Changed-file ESLint: passed.
- Main/preload/renderer build: passed after the final IPC timing adjustment.