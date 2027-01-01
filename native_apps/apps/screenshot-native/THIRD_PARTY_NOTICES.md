# Third-party notices

## PaddleOCR PP-OCRv5 detection and PP-OCRv6 recognition

The bundled detection and recognition models come from the official PaddlePaddle
repositories below.

- Detection model
  `https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx`
- Recognition models
  `https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx`
  `https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx`
- License
  Apache License 2.0

The exact files and SHA-256 values are recorded in `models/ocr/manifest.json`.

## ONNX Runtime

The Windows build embeds the x64 or ARM64 CPU runtime from the official Microsoft
release below, matching the architecture of the screenshot executable.

- Release
  `https://github.com/microsoft/onnxruntime/releases/tag/v1.22.0`
- License
  MIT License
- The file sizes and SHA-256 values for both architectures are in `models/ocr/manifest.json`.

The source project uses the Rust `ort` wrapper to call the ONNX Runtime C API. The
wrapper is configured for dynamic loading and does not download a runtime during the
application workflow.
