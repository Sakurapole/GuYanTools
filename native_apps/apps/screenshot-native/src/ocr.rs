use crate::pixels::Pixels;
use guyantools_native_screenshot_contract::{OcrLanguage, OcrProvider, OcrQuality, OcrResult};
use serde_json::json;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Instant;

#[derive(Debug, Clone)]
pub(crate) struct OcrRequest {
    pub session_id: String,
    pub asset_id: String,
    pub crop_revision: u64,
    pub pixels: Pixels,
    pub language: OcrLanguage,
    pub quality: OcrQuality,
    pub provider: OcrProvider,
    pub cancelled: Arc<AtomicBool>,
}

impl OcrRequest {
    pub(crate) fn check_active(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Relaxed) {
            Err("SCREENSHOT_OCR_CANCELLED".into())
        } else {
            Ok(())
        }
    }
}

// Dropping the session, changing the selection or starting output retires the
// worker's snapshot. A running ONNX batch can finish, later batches are skipped.
#[derive(Default)]
pub(crate) struct Pending(pub Arc<AtomicBool>);

impl Drop for Pending {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

trait OcrBackend {
    fn id(&self) -> &'static str;
    fn recognize(&self, request: &OcrRequest) -> Result<OcrResult, String>;
}

#[cfg(windows)]
struct WindowsOcrProvider;

#[cfg(windows)]
impl OcrBackend for WindowsOcrProvider {
    fn id(&self) -> &'static str {
        "windows-media-ocr"
    }

    fn recognize(&self, request: &OcrRequest) -> Result<OcrResult, String> {
        crate::ocr_windows::recognize(request)
    }
}

#[cfg(windows)]
struct PaddleOcrOnnxProvider;

#[cfg(windows)]
impl OcrBackend for PaddleOcrOnnxProvider {
    fn id(&self) -> &'static str {
        "paddleocr-onnx"
    }

    fn recognize(&self, request: &OcrRequest) -> Result<OcrResult, String> {
        crate::ocr_onnx::recognize(request)
    }
}

#[cfg(not(windows))]
struct UnavailableOnnxProvider;

#[cfg(not(windows))]
impl OcrBackend for UnavailableOnnxProvider {
    fn id(&self) -> &'static str {
        "paddleocr-onnx"
    }

    fn recognize(&self, _request: &OcrRequest) -> Result<OcrResult, String> {
        Err("SCREENSHOT_OCR_RUNTIME_UNSUPPORTED".into())
    }
}

fn provider_from_environment() -> OcrProvider {
    provider_from_name(&std::env::var("GUYANTOOLS_SCREENSHOT_OCR_PROVIDER").unwrap_or_default())
}

pub(crate) fn configured_provider() -> OcrProvider {
    provider_from_environment()
}

fn provider_from_name(value: &str) -> OcrProvider {
    match value.trim().to_ascii_lowercase().as_str() {
        "windows" | "windows-media-ocr" => OcrProvider::WindowsMediaOcr,
        "paddleocr-onnx" | "onnx" => OcrProvider::PaddleocrOnnx,
        _ => OcrProvider::Auto,
    }
}

pub(crate) fn recognize(mut request: OcrRequest) -> Result<(OcrResult, serde_json::Value), String> {
    let started = Instant::now();
    let memory_before = process_memory();
    let preference = if request.provider == OcrProvider::Auto {
        provider_from_environment()
    } else {
        request.provider
    };

    request.check_active()?;
    #[cfg(windows)]
    let result = match preference {
        OcrProvider::WindowsMediaOcr => run_provider(&WindowsOcrProvider, &request),
        OcrProvider::Auto | OcrProvider::PaddleocrOnnx => {
            if preference == OcrProvider::PaddleocrOnnx {
                request.quality = OcrQuality::Accurate;
            }
            run_with_windows_fallback(&PaddleOcrOnnxProvider, &WindowsOcrProvider, &request)
        }
    };
    #[cfg(not(windows))]
    let result = run_provider(&UnavailableOnnxProvider, &request);

    let mut result = result?;
    result.elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
    let memory_after = process_memory();
    let metrics = json!({
        "provider": result.provider,
        "model": result.model,
        "lines": result.lines.len(),
        "providerMs": started.elapsed().as_secs_f64() * 1000.0,
        "workingSetBefore": memory_before.0,
        "workingSetAfter": memory_after.0,
        "privateBytesBefore": memory_before.1,
        "privateBytesAfter": memory_after.1,
        "gpuDedicatedBytes": 0,
        "gpuSharedBytes": 0,
    });
    Ok((result, metrics))
}

fn run_provider(provider: &impl OcrBackend, request: &OcrRequest) -> Result<OcrResult, String> {
    provider.recognize(request).map_err(|error| {
        if error.starts_with("SCREENSHOT_OCR_MODEL_MISSING") {
            format!("{error}:{}", provider.id())
        } else {
            error
        }
    })
}

#[cfg(windows)]
fn run_with_windows_fallback(
    primary: &impl OcrBackend,
    fallback: &impl OcrBackend,
    request: &OcrRequest,
) -> Result<OcrResult, String> {
    match run_provider(primary, request) {
        Ok(result) => Ok(result),
        Err(primary_error) => {
            request.check_active()?;
            match run_provider(fallback, request) {
                Ok(mut result) => {
                    result.warnings.push(format!(
                        "provider fallback: {} failed with {primary_error}",
                        primary.id()
                    ));
                    Ok(result)
                }
                Err(windows_error) => Err(format!(
                    "{primary_error}; windows-media-ocr fallback failed: {windows_error}"
                )),
            }
        }
    }
}

#[cfg(windows)]
fn process_memory() -> (u64, u64) {
    use windows_sys::Win32::System::ProcessStatus::{
        GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcess;
    let mut counters = PROCESS_MEMORY_COUNTERS_EX {
        cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
        ..Default::default()
    };
    let ok = unsafe {
        GetProcessMemoryInfo(
            GetCurrentProcess(),
            (&mut counters as *mut PROCESS_MEMORY_COUNTERS_EX).cast(),
            counters.cb,
        )
    };
    if ok == 0 {
        (0, 0)
    } else {
        (counters.WorkingSetSize as u64, counters.PrivateUsage as u64)
    }
}

#[cfg(not(windows))]
fn process_memory() -> (u64, u64) {
    (0, 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_preference_defaults_to_auto_and_accepts_explicit_paddle() {
        assert_eq!(provider_from_name(""), OcrProvider::Auto);
        assert_eq!(
            provider_from_name("paddleocr-onnx"),
            OcrProvider::PaddleocrOnnx
        );
        assert_eq!(
            provider_from_name("windows-media-ocr"),
            OcrProvider::WindowsMediaOcr
        );
    }

    #[test]
    fn retiring_a_crop_cancels_only_its_own_worker() {
        let old = Pending::default();
        let token = old.0.clone();
        let new = Pending::default();
        drop(old);
        assert!(token.load(Ordering::Relaxed));
        assert!(!new.0.load(Ordering::Relaxed));
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "runs the embedded ONNX runtime on pinned, synthetic desktop images"]
    fn exact_screenshot_text_including_layout() {
        // Check exact strings, including newlines, leading spaces and empty
        // columns. No clipboard, desktop access or installed OCR language pack.
        let cases: &[(&[u8], &str, &str)] = &[
            (include_bytes!("../tests/ocr/chinese.png"), "Chinese",
                "截图识别测试\n保留中文标点，检查窗口和接口。\n这是一段普通文字，不应变成方框。"),
            (include_bytes!("../tests/ocr/kou.png"), "Songti letter vs square",
                "口 口令 人口 路口\n窗口、接口、开口、口罩。"),
            (include_bytes!("../tests/ocr/code.png"), "dark Python",
                "def render(items):\n    for item in items:\n        print(item.strip())\n\n    return len(items)"),
            (include_bytes!("../tests/ocr/table.png"), "TSV",
                "编号\t姓名\t城市\t年龄\n1001\t王磊\t成都\t34\n1002\t李平\t\t29\n1003\t\t深圳\t18"),
            (include_bytes!("../tests/ocr/symbols.png"), "actual boxes",
                "□ 原始方框\n■ 实心方框\n☐ 待办事项\n☑ 已完成\n☒ 已取消"),
            (include_bytes!("../tests/ocr/mixed.png"), "mixed",
                "版本号 v2.4.0 已发布\n运行 GuYanTools 后按 Ctrl + Shift + S 截图。\nOCR 支持中文、English 和 12345。"),
            (include_bytes!("../tests/ocr/paths.png"), "paths",
                "C:\\Work\\My Project\\src\\App.vue\nD:\\Logs\\2026-12-31\\output_01.txt\n./scripts/test-ocr.sh --lang=zh-CN --verbose"),
        ];
        for provider in [OcrProvider::Auto, OcrProvider::PaddleocrOnnx] {
            for &(png, name, expected) in cases {
                let im = image::load_from_memory(png).unwrap().to_rgba8();
                let request = OcrRequest {
                    session_id: "fixtures".into(),
                    asset_id: name.into(),
                    crop_revision: 1,
                    language: OcrLanguage::Auto,
                    quality: OcrQuality::Balanced,
                    provider,
                    cancelled: Default::default(),
                    pixels: Pixels::clone_from_slice(im.as_raw(), im.width(), im.height()),
                };
                let (result, metrics) = recognize(request).unwrap();
                eprintln!("{name} {provider:?} {metrics}");
                assert_eq!(result.provider, "paddleocr-onnx");
                assert_eq!(result.text, expected, "{name} {provider:?}");
                for line in result.lines {
                    assert!(line.rect.is_valid());
                    assert!(line.rect.x + line.rect.width <= im.width() as f64);
                    assert!(line.rect.y + line.rect.height <= im.height() as f64);
                }
            }
        }
    }

    #[cfg(windows)]
    struct FailingBackend;

    #[cfg(windows)]
    impl OcrBackend for FailingBackend {
        fn id(&self) -> &'static str {
            "failing-provider"
        }

        fn recognize(&self, _request: &OcrRequest) -> Result<OcrResult, String> {
            Err("SCREENSHOT_OCR_BACKEND_FAILED: simulated".into())
        }
    }

    #[cfg(windows)]
    struct SuccessfulBackend;

    #[cfg(windows)]
    impl OcrBackend for SuccessfulBackend {
        fn id(&self) -> &'static str {
            "fallback-provider"
        }

        fn recognize(&self, request: &OcrRequest) -> Result<OcrResult, String> {
            Ok(OcrResult {
                session_id: request.session_id.clone(),
                asset_id: request.asset_id.clone(),
                crop_revision: request.crop_revision,
                provider: self.id().into(),
                backend: "test".into(),
                model: "test".into(),
                language: "Auto".into(),
                text: "fallback".into(),
                lines: Vec::new(),
                elapsed_ms: 0.0,
                warnings: Vec::new(),
            })
        }
    }

    #[cfg(windows)]
    #[test]
    fn provider_failure_keeps_a_recoverable_fallback_result() {
        let request = OcrRequest {
            session_id: "s".into(),
            asset_id: "a".into(),
            crop_revision: 1,
            pixels: Pixels::new(1, 1),
            language: OcrLanguage::Auto,
            quality: OcrQuality::Balanced,
            cancelled: Default::default(),
            provider: OcrProvider::Auto,
        };
        let result = run_with_windows_fallback(&FailingBackend, &SuccessfulBackend, &request)
            .expect("fallback should recover");
        assert_eq!(result.text, "fallback");
        assert!(result.warnings[0].contains("provider fallback"));
        request.cancelled.store(true, Ordering::Relaxed);
        let cancelled = run_with_windows_fallback(&FailingBackend, &SuccessfulBackend, &request);
        assert_eq!(cancelled.unwrap_err(), "SCREENSHOT_OCR_CANCELLED");
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "set GUYANTOOLS_OCR_SMOKE_IMAGE to run the existing Windows OCR provider"]
    fn windows_provider_still_recognizes_a_real_image() {
        let path = std::env::var("GUYANTOOLS_OCR_SMOKE_IMAGE")
            .expect("GUYANTOOLS_OCR_SMOKE_IMAGE must point to a PNG or JPEG");
        let image = image::open(path)
            .expect("OCR smoke image must decode")
            .to_rgba8();
        let request = OcrRequest {
            session_id: "windows-smoke-session".into(),
            asset_id: "windows-smoke-asset".into(),
            crop_revision: 1,
            pixels: Pixels::clone_from_slice(image.as_raw(), image.width(), image.height()),
            language: OcrLanguage::Auto,
            quality: OcrQuality::Balanced,
            cancelled: Default::default(),
            provider: OcrProvider::WindowsMediaOcr,
        };
        let result = recognize(request).expect("Windows OCR should remain usable");
        eprintln!("Windows OCR smoke text: {:?}", result.0.text);
        assert!(!result.0.text.trim().is_empty());
    }

    #[cfg(not(windows))]
    #[test]
    fn unavailable_provider_has_a_stable_error_contract_on_non_windows() {
        let pixels = Pixels::new(2, 2);
        let result = recognize(OcrRequest {
            session_id: "s".into(),
            asset_id: "a".into(),
            crop_revision: 1,
            pixels,
            language: OcrLanguage::Auto,
            quality: OcrQuality::Balanced,
            cancelled: Default::default(),
            provider: OcrProvider::Auto,
        });
        assert_eq!(result.unwrap_err(), "SCREENSHOT_OCR_RUNTIME_UNSUPPORTED");
    }
}
