# Native Screenshot OCR Verification

Date: 2026-12-25

## Environment

- GuYanTools development build on Windows.
- Native screenshot plugin rebuilt from the current checkout.
- Display scale observed through CDP at 125 percent.
- OCR provider `windows-media-ocr`.
- OCR backend `windows`.
- GPU memory reported by the CPU provider as zero.
- PaddleOCR provider smoke setting `GUYANTOOLS_SCREENSHOT_OCR_PROVIDER=paddleocr-onnx`.
- Bundled model pack `PP-OCRv5_mobile_det` plus `PP-OCRv5_mobile_rec`.
- Bundled ONNX Runtime `1.22.0` Windows x64 CPU DLL.

## Real flow

The verification used the actual native screenshot flow.

1. Restarted the development build with the rebuilt screenshot plugin.
2. Opened the native screenshot overlay.
3. Dragged a real screen region.
4. Clicked the OCR toolbar action.
5. Waited for the native result panel.
6. Verified recognized text, local result panel rendering and OCR state logs.

The verified result contained Chinese and English mixed text. The result panel showed
the recognized line count and the copy action. The OCR boxes are a separate native
overlay and are not part of the captured image pixels.

## Measured OCR request

The native log recorded this successful request.

```text
O0-ocr-request
O1-crop-ready
O8-ui-result-ready
O9-ocr-complete
```

Measured values from the same request were:

| Metric | Value |
| --- | ---: |
| Crop preparation | 28.36 ms |
| Provider execution | 55.26 ms |
| Total OCR worker time | 83.70 ms |
| Working set before | 83,603,456 bytes |
| Working set after | 83,808,256 bytes |
| Private bytes before | 52,355,072 bytes |
| Private bytes after | 52,178,944 bytes |
| Dedicated GPU memory | 0 bytes |
| Shared GPU memory | 0 bytes |

These are one real request measurements. They are evidence for the current machine,
not a universal performance guarantee. A future benchmark should collect p50 and p95
values across repeated requests and multiple crop sizes.

## Evidence files

The temporary screen captures used during verification were:

```text
C:\Users\laityh\AppData\Local\Temp\guyantools-ocr-final-selection.png
C:\Users\laityh\AppData\Local\Temp\guyantools-ocr-final-verified.png
C:\Users\laityh\AppData\Local\Temp\guyantools-ocr-wide2.png
```

## PaddleOCR model-pack smoke test

The same checkout was run through the native Rust provider test with the official
screen capture at
`C:\Users\laityh\AppData\Local\Temp\guyantools-ocr-final-verified.png`.
The test loaded both embedded ONNX sessions and returned non-empty Chinese, English
and mixed-language text with ordered line rectangles. A representative prefix was
`桌面`, `优化截图功能`, `O Codex Chat`, and `GuYanTools`.

The provider now loads detector and recognizer sessions sequentially and releases them
after the request by default. The smoke request reported 2,655.33 ms provider time,
working set growth from 52,187,136 to 95,883,264 bytes, private bytes growth from
42,213,376 to 55,885,824 bytes, and zero dedicated or shared GPU memory. This reduces
post-request working set growth to about 41.67 MiB and private bytes growth to about
13.04 MiB on the same Debug test process.

The design target for a 4K crop is below 300 MB incremental peak working set. The
current metrics record before and after values, while peak sampling during session
creation remains a separate follow-up measurement. Warm sessions can be retained for
latency experiments with `GUYANTOOLS_SCREENSHOT_OCR_KEEP_SESSIONS=true`.

The provider test also covers the explicit provider selection and the fallback path.
When PaddleOCR initialization or inference fails, the manager tries Windows OCR and
keeps the error in the result warning. When the default Windows provider fails, the
manager tries PaddleOCR before returning a terminal error. No capture, save, copy or
pin state is discarded by either failure path.

The existing Windows provider was run against the same image through the explicit
`windows-media-ocr` provider test. It returned non-empty mixed Chinese and English
text, so adding ONNX Runtime did not replace or disable the Windows OCR path.

The main application's plugin page now exposes the screenshot plugin setting
`ocrProvider`. The selected value is included in `runtime.screenshot.session.open`
and reaches the native session before the OCR button is clicked. The screenshot
overlay itself keeps its existing OCR action and result panel without adding a
second provider selector.

## Package and dependency evidence

The native executable embeds the model, dictionary and runtime bytes. The source
manifest at `native_apps/apps/screenshot-native/models/ocr/manifest.json` records the
SHA-256 values, official model URLs and Apache-2.0 license. The runtime DLL is
materialized into `%TEMP%\guyantools-ocr\onnxruntime-1.22.0` only when PaddleOCR is
first selected, so the plugin package does not depend on a separately installed
runtime.

The release executable measured 52,269,056 bytes. A temporary validated native
plugin archive containing the executable, `guyantools.plugin.json` and
`THIRD_PARTY_NOTICES.md` measured 31,433,461 bytes after ZIP compression. The existing ignored
`bin/screenshot-native.exe` was locked by another process during this run, so the
package check used a temporary staging directory with the newly built release
executable and left the locked file untouched.
