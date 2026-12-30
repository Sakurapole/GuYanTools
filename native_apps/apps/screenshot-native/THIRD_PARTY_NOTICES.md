# Third-party notices

## PaddleOCR PP-OCRv5 mobile models

The bundled detection and recognition models come from the official PaddlePaddle
repositories below.

- Detection model
  `https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx`
- Recognition model
  `https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx`
- License
  Apache License 2.0

The exact files and SHA-256 values are recorded in `models/ocr/manifest.json`.

## ONNX Runtime

The bundled Windows x64 CPU runtime comes from the official Microsoft release below.

- Release
  `https://github.com/microsoft/onnxruntime/releases/tag/v1.22.0`
- License
  MIT License
- Runtime file hash
  `579b636403983254346a5c1d80bd28f1519cd1e284cd204f8d4ff41f8d711559`

The source project uses the Rust `ort` wrapper to call the ONNX Runtime C API. The
wrapper is configured for dynamic loading and does not download a runtime during the
application workflow.
