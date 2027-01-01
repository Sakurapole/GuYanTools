# Native Screenshot OCR Design

Created 2026-12-24 · Updated 2026-12-31

## Decision

The built-in `guyantools.screenshot-native` tool shares the unannotated RGBA
crop already prepared by the screenshot worker. The OCR request avoids mapping
the complete BGRA display again. Image data stays in the native process.

The OCR surface has a provider boundary. The implementation provides the existing
local Windows OCR provider and bundled PaddleOCR ONNX models. Auto prioritizes
local recognition with a small first pass and a larger vocabulary for uncertain
lines. An explicit Windows selection keeps the system recognizer. The plugin page
exposes the screenshot plugin's `ocrProvider` setting, which is passed into the
native screenshot session bootstrap. The development environment variable
`GUYANTOOLS_SCREENSHOT_OCR_PROVIDER` and typed `OcrProvider` contract remain
available for local diagnostics. If the optional second pass fails, the first pass
remains usable. An ONNX failure falls back to Windows OCR. Explicit Windows mode
reports system errors and keeps the editor usable without starting a model.

The production default is a lazy local provider. Opening the screenshot overlay does
not load OCR models or create an OCR session. The first explicit OCR action initializes
the provider on a worker, reports preparation state, and keeps the native UI responsive.

## Goals

- Add an explicit OCR tool to the native screenshot editor.
- Recognize Chinese and English screenshot text and return ordered text lines.
- Return word and line rectangles in crop pixel coordinates.
- Render OCR rectangles locally in Slint without changing saved image pixels.
- Copy the entire recognition result or a selected range of text, including parts of cells.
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
6. The worker reads the confirmed crop shared by the editor.
7. The provider returns ordered lines, words, rectangles, confidence and timing.
8. Slint renders the OCR rectangles locally.
9. The result panel supports free text selection, copying a range and copying the full result.
10. Closing the panel hides both the text and the boxes. The screenshot stays open.
11. Clicking OCR again restores the successful result for an unchanged selection.
12. Changing the crop clears that result and cancels any in-flight work.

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

The worker owns provider initialization and scratch memory. Each session retains
its current request and a successful result for an unchanged crop. Closing,
changing the crop or starting output retires the cancellation token. Model calls
check cancellation between batches. Submission and delivery use session and
generation checks so a late result cannot replace the new selection.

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

- The original unannotated crop remains the source of truth.
- No full-screen PNG or Base64 bridge is used.
- Detector input is resized to a bounded long edge.
- Recognition crops are allocated per batch and released or reused after the batch.
- Detector and recognizer sessions are initialized once per provider generation.
- ONNX inference is serialized per process. The CPU provider uses one inter-op
  thread and up to four intra-op threads, capped by available parallelism.
- Batches group similar widths, with a maximum of eight lines and 1,536 padded
  columns. A single wider line can use up to 3,200 columns. CTC decoding borrows
  the output tensor. The CPU arena and memory pattern cache are disabled.
- Only the model sessions and dictionaries stay warm between screenshots.
  A 60-second idle timer releases them even if no further OCR request arrives.
  `GUYANTOOLS_SCREENSHOT_OCR_KEEP_SESSIONS=false` disables retention in a
  standalone diagnostic process.

The first resource budget is an acceptance target and must be measured on the actual
development machine. OCR must add no model memory before the OCR button is clicked.
The loaded mobile model path should remain below 160 MB incremental working set and
below 300 MB incremental peak working set for a 4K crop. CPU mode must use no GPU
memory. A future WinML path must report dedicated and shared GPU memory separately.

## Provider policy

### Windows OCR provider

This provider is a low-installation-cost path for Windows systems with an available
OCR language resource. It enlarges small inputs within the system image limit,
converts to a `SoftwareBitmap` and maps word rectangles back to crop pixels.
Text assembly uses the word boxes. The system's combined string can lose
line breaks, add spaces within Chinese words and change column order.

### PaddleOCR ONNX provider

The package embeds the official PP-OCRv6 Tiny and Small recognizers alongside
PP-OCRv5 Mobile detection and the architecture-specific ONNX Runtime 1.22.0
CPU library. Flat screenshots use text bands and whitespace to locate cells.
Complex backgrounds use the detector. Auto uses Tiny first and rechecks
uncertain lines and ambiguous symbols with Small. Short passages can be
reviewed together. On long high-confidence lines the review can target an
isolated word or a short span around a doubtful character. This path accepts
only a single-character correction with unchanged surrounding text. A small
set of detector crops goes directly to Small.
Explicit PaddleOCR selects Small. No Python, network access or separately
installed model is needed at runtime.

The layout pass keeps cell coordinates, orders them by row, estimates letter
spacing and indentation, and recovers blank lines from the line pitch. When
cells align with a more complete neighboring row, missing columns receive
empty fields. List markers require optical evidence. The enclosure radical
`囗` can be corrected to `口` inside a Chinese word. Standalone characters and
list symbols are preserved by that rule. Identical pixel layouts can still
come from different whitespace or visually indistinguishable characters.

### Future WinML provider

WinML is an optional accelerator selected by capability. CPU remains the fallback.
DirectML-specific session constraints are isolated in the provider and never leak into
the screenshot editor or contract.

## UI behavior

- OCR is a toolbar action with the same icon button component as other tools.
- The button is disabled until a valid crop exists.
- OCR progress is shown in the editor status area.
- OCR boxes are a separate overlay layer.
- The header buttons show hints above the panel when space permits and below
  the buttons near the top edge. Each hint stays within the window width.
- The read-only preview scrolls on both axes without soft wrapping. One selection
  can cross lines, blank lines and table cells in either direction. With focus
  inside the preview, Ctrl+A selects the result. Ctrl+C, Ctrl+Insert and the
  context menu copy the selection.
- The header copy button always sends the complete text. Both copy paths preserve
  the original line breaks, indentation and tab-separated fields, including empty
  cells. Only the preview uses measured spaces to align adjacent tabular rows.
- Closing the panel cancels an active recognition request and hides the boxes.
  Late recognition and clipboard responses cannot reopen the panel. A completed
  non-empty result remains available for the same crop until output starts or
  the screenshot session ends.
- Text is copied without OCR rectangles.
- Saving a screenshot does not include OCR boxes unless a future explicit export mode
  is enabled.
- Closing the editor cancels the worker and drops the result.
- Re-cropping invalidates the result immediately.
- OCR failure leaves the current screenshot editable and saveable.

## Metrics

The UI emits O0, O1, O8 and O9. The intermediate rows describe logical
processing steps, which can be skipped depending on the input.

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

Completed requests report provider, model, line count, crop preparation, provider
and total worker time, and process working set and private bytes before and
after recognition. Measure peak usage separately. The CPU path emits zero for
its GPU counters. These metrics do not contain recognized text.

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
- Native panel tests exercise hint placement at the window edges, drag selection
  after scrolling, Unicode and TSV clipboard payloads, closing during recognition,
  cached reopening, stale replies and invalidation after a resize.
- Provider tests cover unavailable language and missing model behavior.
- A real Windows run must click the OCR tool on a Chinese and English test image,
  display rectangles, copy text, resize the crop, and verify that old results vanish.
- A repeated run must record the memory plateau after at least twenty OCR requests.
- The final report separates measured values from targets and estimates.

## Measured results

See [the December 31 comparison](../benchmarks/2026-12-31-native-screenshot-ocr.md)
for sample coverage, timings, exact-text results and known limitations.

## Research basis

The design follows the official Windows.Media.Ocr API, Windows SoftwareBitmap API,
ONNX Runtime performance and execution-provider documentation, and PaddleOCR model
and deployment documentation reviewed on 2026-12-24. The current desktop package
uses NSIS, so Windows OCR package-identity behavior is treated as a capability and
not as the only provider.
