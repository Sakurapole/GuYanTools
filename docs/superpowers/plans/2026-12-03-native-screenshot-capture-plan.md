# Native Screenshot Capture Implementation Plan

**Goal:** Replace the Electron `desktopCapturer` screen-capture hot path with a native Windows capture service exposed through the existing Rust N-API boundary, then compare baseline and post-change latency with the same measurement protocol.

**Architecture:** Keep the existing Vue/Electron overlay and screenshot contracts, but move display-frame acquisition and region cropping into `multi_platform_core`. The native service will maintain the latest display frame per display and expose synchronous/async N-API calls for refresh and region capture; the overlay open path will no longer call `desktopCapturer`.

**Tech Stack:** Rust 2021, `windows-sys`, `image`, napi-rs, Electron Forge/Vite, Vue 3, TypeScript, Vitest.

**Spec:** User request to record current screenshot metrics, implement the native capture solution, and compare the same metrics afterward.

## Global Constraints

- Preserve existing screenshot IPC contracts unless a native capture method must be added.
- Do not modify unrelated dirty worktree files.
- Renderer access to native capture must go through preload and typed contracts.
- Keep the existing annotation, theme, selection resizing, and two-decimal dimensions behavior.
- Record measured values separately from targets and estimates.
- Do not claim WGC/DXGI support until the Windows build and runtime smoke test prove it.

---

### Task 1: Capture baseline

**Files:**
- Create: `docs/superpowers/benchmarks/2026-12-03-screenshot-capture-baseline.md`
- Modify: `desktop/src/main/screenshot/window.ts` only if additional timing markers are required.
- Modify: `desktop/src/windows/screenshot/App.vue` only if renderer timing markers are required.

**Steps:**
- [ ] Start the current Electron app with the local CDP endpoint.
- [ ] Collect process working set/private bytes and renderer CDP metrics before and after opening the screenshot overlay.
- [ ] Record main-process timestamps for IPC entry, window-ready, `win.show`, renderer mount, options receipt, and first animation frame.
- [ ] Run at least five warm opens and three cold/restarted opens.
- [ ] Write p50/p95 values and mark missing measurements explicitly.

---

### Task 2: Native capture API contract

**Files:**
- Modify: `desktop/src/contracts/screenshot.ts`
- Modify: `desktop/src/preload.ts`
- Modify: `multi_platform_core/src/bindings/napi.rs`
- Create: `multi_platform_core/src/screenshot/native_capture.rs`
- Modify: `multi_platform_core/src/screenshot/mod.rs`

**Steps:**
- [ ] Define native frame metadata: display id, bounds, scale factor, pixel width/height, capture timestamp.
- [ ] Expose `nativeScreenshotCapture(displayId)` and `nativeScreenshotCaptureRegion(displayId, region)` through N-API.
- [ ] Return PNG bytes/base64-compatible data without making the renderer access Node or native modules directly.
- [ ] Add non-Windows fallback errors with explicit unsupported-platform messages.
- [ ] Add Rust unit tests for crop rectangle conversion and bounds validation.

---

### Task 3: Windows native frame implementation

**Files:**
- Modify: `multi_platform_core/Cargo.toml`
- Create/modify: `multi_platform_core/src/screenshot/native_capture.rs`

**Steps:**
- [ ] Add only the Windows API feature flags required by the selected capture implementation.
- [ ] Implement one-display capture using the least expensive available Windows-native path supported by the current toolchain.
- [ ] Keep latest frame state scoped by display id and invalidate it when display topology changes.
- [ ] Crop and encode in native code to avoid transferring full-screen images through Electron.
- [ ] Return actionable errors when Windows capture cannot start or produces no frame.
- [ ] Add a small standalone N-API/Rust smoke path for one full display and one region crop.

---

### Task 4: Integrate desktop screenshot flow

**Files:**
- Modify: `desktop/src/main/screenshot/capture.ts`
- Modify: `desktop/src/main/screenshot/ipc.ts`
- Modify: `desktop/src/main/screenshot/window.ts`
- Modify: `desktop/src/windows/screenshot/App.vue`
- Modify: `desktop/src/main/screenshot/window_detection.ts` only if it remains on the hot path.

**Steps:**
- [ ] Remove full-resolution `desktopCapturer` screen capture from the screenshot-open path.
- [ ] Start native display refresh after the overlay is ready or before first selection without blocking overlay display.
- [ ] Use native region capture when the user completes a selection.
- [ ] Keep the existing fallback path only for unsupported native capture, with explicit timing/error logs.
- [ ] Defer approximate window detection until it is actually needed.
- [ ] Preserve reused-window state reset and annotation behavior.

---

### Task 5: Benchmark and compare

**Files:**
- Modify: `docs/superpowers/benchmarks/2026-12-03-screenshot-capture-baseline.md`
- Create: `docs/superpowers/benchmarks/2026-12-03-screenshot-capture-native-comparison.md`
- Modify: `desktop/src/main/screenshot/screenshot_behavior.test.ts`

**Steps:**
- [ ] Run the exact baseline sampling protocol against the native implementation.
- [ ] Record cold/warm overlay-open latency, first-frame latency, region-capture latency, and process/renderer memory.
- [ ] Compare p50/p95 values and explain environmental variance.
- [ ] Run desktop typecheck, lint, focused tests, native debug build, and renderer build.
- [ ] Do not claim the native path is faster unless the same protocol has fresh measurements for both versions.

---