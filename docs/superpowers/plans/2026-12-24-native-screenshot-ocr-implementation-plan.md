# Native Screenshot OCR Implementation Plan

**Goal:** Add a local OCR tool to the existing Rust/Slint screenshot plugin, with
bounded resource use, stale-request protection, native result rendering, and a real
Windows verification run.

**Spec:** `docs/superpowers/specs/2026-12-24-native-screenshot-ocr-design.md`

**Architecture:** Keep OCR inside `native_apps/apps/screenshot-native`. Reuse the
current raw BGRA frame and crop. Add a provider boundary, a worker-owned OCR manager,
typed runtime messages, local Slint overlays, and metrics. Keep model loading lazy.

**Implementation boundary:** Do not modify `multi_platform_core`. Do not restore the
old web screenshot window. Do not add a Python runtime to the screenshot plugin.

---

## Task 1. Freeze the current worktree and contracts

**Files to inspect:**

- `native_apps/apps/screenshot-native/src/main.rs`
- `native_apps/apps/screenshot-native/src/runtime.rs`
- `native_apps/apps/screenshot-native/src/pixels.rs`
- `native_apps/apps/screenshot-native/ui/main.slint`
- `native_apps/crates/native-screenshot-contract/src/lib.rs`
- `desktop/src/contracts/native_screenshot.ts`
- `desktop/src/contracts/screenshot.ts`

**Steps:**

- [ ] Confirm existing dirty files and do not overwrite unrelated work.
- [ ] Record the current screenshot session, crop revision and event flow.
- [ ] Confirm the plugin has raw BGRA access at OCR time.
- [ ] Confirm the native runtime channel can carry structured OCR messages.
- [ ] Confirm existing clipboard and theme APIs can be reused.

**Verification:** `git status --short`, targeted source inspection, and existing
screenshot tests.

## Task 2. Add the OCR contracts

**Files:**

- Modify `native_apps/crates/native-screenshot-contract/src/lib.rs`.
- Modify `desktop/src/contracts/native_screenshot.ts`.
- Modify `desktop/src/contracts/screenshot.ts` only where the shared public type is
  still used by the current plugin bridge.
- Add contract tests beside existing native screenshot tests.

**Steps:**

- [ ] Add OCR channel constants.
- [ ] Add language and quality enums.
- [ ] Add OCR request, word, line, result and state types.
- [ ] Add provider and backend identifiers.
- [ ] Add explicit OCR error codes.
- [ ] Add serde round-trip tests.
- [ ] Add stale-result identity tests.

**Verification:** Rust contract tests and TypeScript contract tests.

## Task 3. Define the provider boundary

**Files:**

- Create `native_apps/apps/screenshot-native/src/ocr.rs`.
- Create `native_apps/apps/screenshot-native/src/ocr_provider.rs`.
- Create provider-specific modules under `src/ocr/` if the compiler layout needs it.

**Steps:**

- [ ] Define `OcrProvider`, `OcrRequest`, `OcrResult`, `OcrLine` and `OcrWord`.
- [ ] Define cancellation generation and request identity.
- [ ] Define provider initialization state.
- [ ] Define provider capability reporting.
- [ ] Add a deterministic unavailable provider for missing runtime/model tests.
- [ ] Keep UI-independent result ordering and coordinate mapping in this layer.

**Verification:** unit tests for line ordering, identity checks, cancellation and
rectangle mapping.

## Task 4. Implement the Windows local provider

**Files:**

- Modify `native_apps/apps/screenshot-native/Cargo.toml`.
- Create `native_apps/apps/screenshot-native/src/ocr_windows.rs`.
- Modify Windows feature flags for the `windows` crate only as required.

**Steps:**

- [ ] Initialize Windows Runtime on the OCR worker thread.
- [ ] Convert the bounded crop buffer into `SoftwareBitmap` without PNG encoding.
- [ ] Create the OCR engine from user profile languages.
- [ ] Recognize asynchronously and wait off the Slint thread.
- [ ] Extract lines, words and bounding rectangles.
- [ ] Convert WinRT coordinates into crop pixel coordinates.
- [ ] Return explicit unavailable-language and package-identity errors.
- [ ] Verify behavior on the current development machine.

**Verification:** a native Windows OCR smoke test with a synthetic image and a real
desktop screenshot. If package identity prevents the provider, preserve the explicit
capability result and continue to the ONNX provider task.

## Task 5. Add the bundled ONNX provider boundary and model manifest

**Files:**

- Create `native_apps/apps/screenshot-native/src/ocr_onnx.rs`.
- Create `native_apps/apps/screenshot-native/models/ocr/manifest.json`.
- Add model assets only after their license and hash are recorded.
- Modify `native_apps/apps/screenshot-native/guyantools.plugin.json` if model files
  need an explicit package declaration.

**Steps:**

- [ ] Select the exact PP-OCRv5 mobile ONNX exports and dictionary.
- [ ] Record model version, source, license and SHA-256 values.
- [ ] Add lazy runtime loading.
- [ ] Configure CPU execution with bounded threads.
- [ ] Add detector input preprocessing and result decoding.
- [ ] Add recognition crop batching and dictionary decoding.
- [ ] Add model validation before Session creation.
- [ ] Keep model loading failure recoverable.

**Verification:** model file hash check, provider initialization test, detector and
recognizer shape tests, and a known-image OCR test.

## Task 6. Connect the worker to the screenshot session

**Files:**

- Modify `native_apps/apps/screenshot-native/src/main.rs`.
- Modify `native_apps/apps/screenshot-native/src/runtime.rs`.
- Modify `native_apps/apps/screenshot-native/src/pixels.rs` only for bounded OCR crop
  helpers when necessary.

**Steps:**

- [ ] Add `OcrManager` to the session owner.
- [ ] Add OCR request handling through the runtime command channel.
- [ ] Send raw crop ownership to the worker without PNG or Base64.
- [ ] Emit O0-O9 metrics.
- [ ] Cancel on session close, crop change and newer OCR request.
- [ ] Reject stale results using session, asset and crop revision.
- [ ] Keep save, copy, pin and annotation actions independent.
- [ ] Add process memory and CPU metrics around OCR.

**Verification:** headless tests for success, cancellation, crop revision change,
session close, provider failure and repeated requests.

## Task 7. Add native OCR UI

**Files:**

- Modify `native_apps/apps/screenshot-native/ui/main.slint`.
- Create `native_apps/apps/screenshot-native/ui/ocr.slint` if a separate component is
  useful.
- Modify native Rust event wiring in `main.rs`.

**Steps:**

- [ ] Add the OCR toolbar action.
- [ ] Disable it without a valid crop.
- [ ] Show OCR progress and failure states.
- [ ] Add OCR rectangles as a separate local overlay layer.
- [ ] Add a text result panel.
- [ ] Add copy-all and copy-line actions.
- [ ] Add hide/show OCR boxes.
- [ ] Make the overlay follow crop movement and editor coordinate transforms.
- [ ] Keep OCR boxes out of final image materialization by default.
- [ ] Follow the existing light, dark, normal and acrylic theme bindings.

**Verification:** Slint headless interaction tests for button state, result rendering,
copy actions, crop changes and theme changes.

## Task 8. Resource controls and diagnostics

**Files:**

- Create `native_apps/apps/screenshot-native/src/ocr_metrics.rs`.
- Add metrics to existing native runtime logs.
- Add a diagnostic section to the screenshot specification.

**Steps:**

- [ ] Cap CPU threads at the configured limit.
- [ ] Reuse preprocessing and recognition scratch buffers.
- [ ] Limit recognition batch size.
- [ ] Add the idle Session release timer.
- [ ] Record working set, private bytes and CPU time.
- [ ] Add GPU memory fields with zero values for CPU mode.
- [ ] Add warnings for input downscaling and provider fallback.

**Verification:** twenty repeated OCR requests and before/after process metrics.

## Task 9. Real Windows validation

**Files:**

- Add a temporary validation script outside the repository when needed.
- Add a permanent benchmark note under `docs/superpowers/benchmarks/` only after
  measurements are complete.

**Steps:**

- [ ] Build the native screenshot plugin.
- [ ] Stop the old development instance if it holds the plugin binary.
- [ ] Restart GuYanTools with the new plugin.
- [ ] Capture a Chinese UI region and run OCR.
- [ ] Capture an English or mixed-language region and run OCR.
- [ ] Copy all text and one line.
- [ ] Change the crop and confirm the old boxes disappear.
- [ ] Cancel during OCR and confirm the editor remains usable.
- [ ] Run twenty OCR requests and record memory plateau.
- [ ] Capture screenshots of the OCR result UI in light, dark and acrylic themes.

**Verification:** actual screenshots, logs with O0-O9, process metrics and copied text.

## Task 10. Final review

- [ ] Run targeted Rust tests.
- [ ] Run native UI menu and component tests.
- [ ] Run TypeScript contract tests.
- [ ] Run `git diff --check` on task files.
- [ ] Inspect the final diff for unrelated changes.
- [ ] Separate measured values, targets and unverified future work.
- [ ] Update the spec with any implementation decisions that changed during work.

---

## Implementation status for this delivery

The two local providers are implemented in the native plugin worker. Windows OCR
remains the default provider. The PaddleOCR provider is selected with the public
`OcrProvider::PaddleocrOnnx` value or the
`GUYANTOOLS_SCREENSHOT_OCR_PROVIDER=paddleocr-onnx` development setting. Provider
failure is recoverable and the manager falls back to the other local provider when it
is available.

The main application plugin page now exposes the native screenshot plugin's
`ocrProvider` select setting. Its value is passed in the screenshot session bootstrap
so each capture uses the selected provider without adding a control to the main
application settings page.

The bundled PaddleOCR provider uses the official PP-OCRv5 mobile detection and
recognition ONNX exports and a bundled Microsoft ONNX Runtime 1.22.0 CPU DLL. Model
and runtime bytes are embedded in the native executable, then the runtime DLL is
materialized in a private temporary directory before the first ONNX request. The
plugin does not start Python, PaddlePaddle or a cloud process.

Detector and recognizer sessions are loaded sequentially. They are released after a
request by default to keep the post-request process footprint low. Warm sessions can
be retained for latency experiments with `GUYANTOOLS_SCREENSHOT_OCR_KEEP_SESSIONS`.

The delivered scope has completed the following items.

- [x] OCR contracts and channel constants.
- [x] Provider boundary with Windows OCR and PaddleOCR ONNX implementations.
- [x] Raw crop worker path with no PNG or Base64 bridge.
- [x] Crop revision and session identity protection.
- [x] Native toolbar action, result panel, OCR rectangles and clipboard action.
- [x] CPU and process memory metrics, including zero GPU values for the current
  Windows provider.
- [x] Rust, Slint, contract and TypeScript tests.
- [x] Real Windows development-build verification with Chinese and English text,
  OCR result UI and O0/O1/O8/O9 logs.
- [x] Bundle PP-OCRv5 mobile ONNX models, the character dictionary, and the official
  ONNX Runtime Windows x64 CPU library with SHA-256 records.
- [x] Run a real-image PaddleOCR smoke test and verify provider fallback behavior in
  the provider unit path.
