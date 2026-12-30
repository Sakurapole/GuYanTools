# Native Screenshot OCR Design

Date: 2026-12-24

## Decision

The OCR tool is implemented inside `guyantools.screenshot-native`. It consumes the
already-cropped raw BGRA pixels owned by the current screenshot session. It does not
encode the crop as PNG, send image bytes through Electron IPC, or block the Slint UI
thread.

The OCR surface has a provider boundary. The implementation provides the existing
local Windows OCR provider and a bundled PaddleOCR ONNX provider using PP-OCRv5
mobile models. Windows OCR remains the default. The main application's plugin page
exposes the screenshot plugin's `ocrProvider` setting, which is passed into the
native screenshot session bootstrap. The development environment variable
`GUYANTOOLS_SCREENSHOT_OCR_PROVIDER` and typed `OcrProvider` contract remain
available for local diagnostics. A provider failure never invalidates the capture,
editor, save, copy, or pin paths, and the manager attempts the other local provider
before reporting a terminal OCR error.

The production default is a lazy local provider. Opening the screenshot overlay does
not load OCR models or create an OCR session. The first explicit OCR action initializes
the provider on a worker, reports preparation state, and keeps the native UI responsive.

## Goals

- Add an explicit OCR tool to the native screenshot editor.
- Recognize Chinese and English screenshot text and return ordered text lines.
- Return word and line rectangles in crop pixel coordinates.
- Render OCR rectangles locally in Slint without changing saved image pixels.
- Copy all recognized text or one selected line to the system clipboard.
- Cancel stale work when the session closes or the crop revision changes.
- Keep OCR initialization out of screenshot-open and region-selection latency.
- Bound CPU threads, scratch buffers, model sessions, and OCR concurrency.
- Emit O0-O9 OCR timing and resource metrics for subsequent optimization.
- Allow a CPU backend today and a WinML backend later without changing the UI contract.

## Non-goals

- Cloud OCR as the default path.
- OCR during every mouse move or selection resize.
- Writing OCR rectangles or text into the exported screenshot by default.
- Modifying `multi_platform_core` for screenshot OCR.
- Starting a Python or Conda process from the screenshot workflow.
- Requiring a GPU or NPU for the first usable implementation.
- Automatic OCR of annotations in the first version.

## User flow

1. The user opens the screenshot overlay.
2. The user selects a region and enters the editor.
3. The OCR tool becomes enabled.
4. The user clicks OCR.
5. The native editor shows `正在识别文字` while the worker runs.
6. The worker reads the current crop from the raw BGRA frame.
7. The provider returns ordered lines, words, rectangles, confidence and timing.
8. Slint renders the OCR rectangles locally.
9. A result panel shows the recognized text and copy actions.
10. If the crop changes, the old OCR result is hidden and its request is cancelled.

## Architecture

```text
Screenshot Session
  └── raw BGRA frame and Crop
        └── OcrManager
              ├── request cancellation and cropRevision guard
              ├── bounded worker
              ├── OcrProvider
              │     ├── Windows OCR provider
              │     └── PaddleOCR ONNX provider boundary
              ├── coordinate mapping
              ├── metrics
              └── native runtime event
                    └── Slint OCR overlay and result panel
```

The worker owns provider initialization and scratch memory. The UI thread only owns
request state, result state, and rendering models. At most one OCR task runs for a
plugin instance. A newer request replaces a queued request and invalidates a running
request through a cancellation generation.

## Contract

The native contract adds `runtime.screenshot.ocr` and
`runtime.screenshot.ocr.state` messages.

An OCR request contains:

- `sessionId`
- `assetId`
- `cropRevision`
- `language`
- `quality`
- `includeAnnotations`, reserved for a later version

An OCR result contains:

- request identity and crop revision
- provider and backend
- model identifier
- full text
- ordered lines
- words per line
- rectangles in crop pixel coordinates
- confidence values
- elapsed stages
- warnings

The result is accepted only when the session, asset and crop revision still match.

## Pixel and memory policy

- The raw BGRA crop remains the source of truth.
- No full-screen PNG or Base64 bridge is used.
- Detector input is resized to a bounded long edge.
- Recognition crops are allocated per batch and released or reused after the batch.
- Detector and recognizer sessions are initialized once per provider generation.
- OCR is serialized per plugin instance.
- The default worker uses two intra-op threads and one inter-op thread.
- Four threads is the maximum automatic CPU setting.
- The provider may keep model sessions warm while the screenshot plugin is active.
- Sessions are released after an idle timeout to return memory to the host.

The first resource budget is an acceptance target and must be measured on the actual
development machine. OCR must add no model memory before the OCR button is clicked.
The loaded mobile model path should remain below 160 MB incremental working set and
below 300 MB incremental peak working set for a 4K crop. CPU mode must use no GPU
memory. A future WinML path must report dedicated and shared GPU memory separately.

## Provider policy

### Windows OCR provider

This provider is a low-installation-cost path for Windows systems with an available
OCR language resource. It uses raw pixels converted to a `SoftwareBitmap`, then maps
the returned words and lines to the crop coordinate system. If the host lacks package
identity or an OCR language resource, it reports an unavailable provider and the
manager can continue with the bundled ONNX provider.

### PaddleOCR ONNX provider

The target bundled model is PP-OCRv5 mobile detection plus recognition. The model
files, dictionary and hashes are plugin-owned. The runtime is native and does not
start Python or PaddlePaddle. PP-OCRv6 small is reserved for a later multilingual
start Python or PaddlePaddle. The delivered Windows package embeds the official
PaddlePaddle ONNX exports and the Microsoft ONNX Runtime 1.22.0 CPU DLL. The DLL is
materialized in a private temporary directory only when this provider is first used.
PP-OCRv6 small is reserved for a later multilingual model pack.

### Future WinML provider

WinML is an optional accelerator selected by capability. CPU remains the fallback.
DirectML-specific session constraints are isolated in the provider and never leak into
the screenshot editor or contract.

## UI behavior

- OCR is a toolbar action with the same icon button component as other tools.
- The button is disabled until a valid crop exists.
- OCR progress is shown in the editor status area.
- OCR boxes are a separate overlay layer.
- OCR boxes can be hidden without discarding text.
- Text is copied without OCR rectangles.
- Saving a screenshot does not include OCR boxes unless a future explicit export mode
  is enabled.
- Closing the editor cancels the worker and drops the result.
- Re-cropping invalidates the result immediately.
- OCR failure leaves the current screenshot editable and saveable.

## Metrics

The OCR stages are:

| Stage | Meaning |
| --- | --- |
| O0 | OCR request accepted. |
| O1 | Crop and identity validated. |
| O2 | Preprocessing started. |
| O3 | Detector input prepared. |
| O4 | Provider and model session ready. |
| O5 | Text detection started. |
| O6 | Text detection finished. |
| O7 | Recognition and post-processing finished. |
| O8 | Native UI result model updated. |
| O9 | OCR request completed or failed. |

Every completed request records provider, backend, model, image size, line count,
stage durations, CPU time, process working set, private bytes, and GPU memory when an
accelerated provider is active.

## Error handling

The implementation uses explicit errors including:

- `SCREENSHOT_OCR_UNAVAILABLE`
- `SCREENSHOT_OCR_MODEL_MISSING`
- `SCREENSHOT_OCR_MODEL_INVALID`
- `SCREENSHOT_OCR_RUNTIME_LOAD_FAILED`
- `SCREENSHOT_OCR_LANGUAGE_UNAVAILABLE`
- `SCREENSHOT_OCR_CANCELLED`
- `SCREENSHOT_OCR_STALE_RESULT`
- `SCREENSHOT_OCR_OUT_OF_MEMORY`
- `SCREENSHOT_OCR_BACKEND_FAILED`

Provider failure is recoverable. A failed OCR request never closes or corrupts the
screenshot editor.

## Verification requirements

- Headless contract tests cover request identity and stale-result rejection.
- Native tests cover coordinate mapping, ordering, cancellation, and resource limits.
- Provider tests cover unavailable language and missing model behavior.
- A real Windows run must click the OCR tool on a Chinese and English test image,
  display rectangles, copy text, resize the crop, and verify that old results vanish.
- A repeated run must record the memory plateau after at least twenty OCR requests.
- The final report separates measured values from targets and estimates.

## Research basis

The design follows the official Windows.Media.Ocr API, Windows SoftwareBitmap API,
ONNX Runtime performance and execution-provider documentation, and PaddleOCR model
and deployment documentation reviewed on 2026-12-24. The current desktop package
uses NSIS, so Windows OCR package-identity behavior is treated as a capability and
not as the only provider.
