#![cfg(windows)]

use crate::ocr::OcrRequest;
use guyantools_native_screenshot_contract::{OcrLine, OcrResult, OcrWord, Rect};
use image::{imageops, RgbaImage};
use ort::{
    session::{builder::GraphOptimizationLevel, Session},
    value::Tensor,
};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const DET_MODEL: &[u8] = include_bytes!("../models/ocr/det/inference.onnx");
const DET_CONFIG: &str = include_str!("../models/ocr/det/inference.yml");
const REC_MODEL: &[u8] = include_bytes!("../models/ocr/rec/inference.onnx");
const REC_CONFIG: &str = include_str!("../models/ocr/rec/inference.yml");
#[cfg(target_arch = "aarch64")]
const ORT_DLL: &[u8] = include_bytes!("../models/ocr/runtime/arm64/onnxruntime.dll");
#[cfg(not(target_arch = "aarch64"))]
const ORT_DLL: &[u8] = include_bytes!("../models/ocr/runtime/onnxruntime.dll");

const DET_LIMIT_SIDE: usize = 960;
const DET_THRESHOLD: f32 = 0.3;
const DET_BOX_THRESHOLD: f32 = 0.6;
const DET_UNCLIP_RATIO: f32 = 1.5;
const REC_HEIGHT: usize = 48;
const REC_MAX_WIDTH: usize = 3200;
const REC_BATCH_SIZE: usize = 8;
const SESSION_IDLE_TIMEOUT: Duration = Duration::from_secs(60);

struct OnnxEngine {
    detector: Option<Session>,
    recognizer: Option<Session>,
    characters: Vec<String>,
    last_used: Instant,
}

#[derive(Debug, Clone, Copy)]
struct DetectedBox {
    rect: Rect,
}

#[derive(Debug, Clone)]
struct RecognitionCrop {
    rect: Rect,
    image: RgbaImage,
    width: usize,
}

static ENGINE: OnceLock<Mutex<Option<OnnxEngine>>> = OnceLock::new();
static RUNTIME_PATH: OnceLock<Result<PathBuf, String>> = OnceLock::new();

pub(crate) fn recognize(request: &OcrRequest) -> Result<OcrResult, String> {
    if request.pixels.width() == 0 || request.pixels.height() == 0 {
        return Err("SCREENSHOT_OCR_BACKEND_FAILED: empty crop".into());
    }
    let mut engine = ENGINE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: provider lock poisoned".to_owned())?;
    if engine
        .as_ref()
        .is_some_and(|value| value.last_used.elapsed() >= SESSION_IDLE_TIMEOUT)
    {
        *engine = None;
    }
    if engine.is_none() {
        *engine = Some(OnnxEngine::load()?);
    }
    let engine = engine.as_mut().expect("ONNX engine initialized");
    engine.last_used = Instant::now();
    let source = rgba_image(&request.pixels)?;
    if engine.detector.is_none() {
        engine.detector = Some(build_session(DET_MODEL)?);
    }
    let (det_tensor, det_h, det_w) = preprocess_detection(&source);
    let (det_shape, det_values) = {
        let detector = engine
            .detector
            .as_mut()
            .expect("detector session initialized");
        run_tensor(detector, det_tensor, [1, 3, det_h, det_w])?
    };
    if !keep_sessions() {
        engine.detector = None;
    }
    let boxes = decode_detection(
        &det_shape,
        &det_values,
        source.width() as usize,
        source.height() as usize,
    );
    if boxes.is_empty() {
        return Ok(empty_result(request, "PaddleOCR returned no text boxes"));
    }

    let mut lines = Vec::new();
    if engine.recognizer.is_none() {
        engine.recognizer = Some(build_session(REC_MODEL)?);
    }
    for batch in boxes.chunks(REC_BATCH_SIZE) {
        let crops = batch
            .iter()
            .filter_map(|item| make_recognition_crop(&source, item.rect))
            .collect::<Vec<_>>();
        if crops.is_empty() {
            continue;
        }
        let max_width = crops.iter().map(|crop| crop.width).max().unwrap_or(1);
        let tensor_data = preprocess_recognition(&crops, max_width);
        let (shape, values) = {
            let recognizer = engine
                .recognizer
                .as_mut()
                .expect("recognizer session initialized");
            run_tensor(
                recognizer,
                tensor_data,
                [crops.len(), 3, REC_HEIGHT, max_width],
            )?
        };
        for (index, (text, confidence)) in decode_recognition(&shape, &values, &engine.characters)
            .into_iter()
            .enumerate()
        {
            if text.is_empty() || confidence < 0.0 {
                continue;
            }
            let rect = crops[index].rect;
            lines.push(OcrLine {
                text: text.clone(),
                confidence,
                rect,
                words: vec![OcrWord {
                    text,
                    confidence,
                    rect,
                }],
            });
        }
    }
    if !keep_sessions() {
        engine.recognizer = None;
    }
    lines.sort_by(|left, right| {
        left.rect
            .y
            .partial_cmp(&right.rect.y)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                left.rect
                    .x
                    .partial_cmp(&right.rect.x)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });
    let text = lines
        .iter()
        .map(|line| line.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    Ok(OcrResult {
        session_id: request.session_id.clone(),
        asset_id: request.asset_id.clone(),
        crop_revision: request.crop_revision,
        provider: "paddleocr-onnx".into(),
        backend: "onnxruntime-cpu".into(),
        model: "PP-OCRv5_mobile_det+PP-OCRv5_mobile_rec".into(),
        language: format!("{:?}", request.language),
        text,
        lines,
        elapsed_ms: 0.0,
        warnings: vec![
            "PaddleOCR PP-OCRv5 mobile models are bundled from PaddlePaddle official ONNX exports."
                .into(),
            format!("quality={:?}; cpuThreads=2", request.quality),
        ],
    })
}

impl OnnxEngine {
    fn load() -> Result<Self, String> {
        let runtime = ensure_runtime_dll()?;
        ort::init_from(runtime.to_string_lossy().to_string())
            .with_name("guyantools-screenshot-ocr")
            .with_telemetry(false)
            .commit()
            .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
        let characters = parse_character_dict(REC_CONFIG)?;
        if !DET_CONFIG.contains("PP-OCRv5_mobile_det") || characters.is_empty() {
            return Err("SCREENSHOT_OCR_MODEL_INVALID: PP-OCRv5 manifest mismatch".into());
        }
        Ok(Self {
            detector: None,
            recognizer: None,
            characters,
            last_used: Instant::now(),
        })
    }
}

fn keep_sessions() -> bool {
    std::env::var("GUYANTOOLS_SCREENSHOT_OCR_KEEP_SESSIONS")
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

fn build_session(model: &[u8]) -> Result<Session, String> {
    Session::builder()
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?
        .with_intra_threads(2)
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?
        .with_inter_threads(1)
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?
        .commit_from_memory(model)
        .map_err(|error| format!("SCREENSHOT_OCR_MODEL_INVALID: {error}"))
}

fn ensure_runtime_dll() -> Result<&'static Path, String> {
    RUNTIME_PATH
        .get_or_init(|| {
            let dir = std::env::temp_dir()
                .join("guyantools-ocr")
                .join("onnxruntime-1.22.0");
            // An emulated x64 instance can still have its own copy loaded.
            #[cfg(target_arch = "aarch64")]
            let dir = dir.join("arm64");
            std::fs::create_dir_all(&dir)
                .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
            let path = dir.join("onnxruntime.dll");
            let needs_write = std::fs::metadata(&path)
                .map(|metadata| metadata.len() != ORT_DLL.len() as u64)
                .unwrap_or(true);
            if needs_write {
                let temporary = dir.join("onnxruntime.dll.tmp");
                std::fs::write(&temporary, ORT_DLL)
                    .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
                std::fs::rename(&temporary, &path)
                    .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
            }
            Ok(path)
        })
        .as_deref()
        .map_err(Clone::clone)
}

fn rgba_image(pixels: &crate::pixels::Pixels) -> Result<RgbaImage, String> {
    RgbaImage::from_raw(pixels.width(), pixels.height(), pixels.as_bytes().to_vec())
        .ok_or_else(|| "SCREENSHOT_OCR_BACKEND_FAILED: invalid RGBA crop".into())
}

fn preprocess_detection(source: &RgbaImage) -> (Vec<f32>, usize, usize) {
    let original_w = source.width() as usize;
    let original_h = source.height() as usize;
    let scale = (DET_LIMIT_SIDE as f64 / original_w.max(original_h) as f64).min(1.0);
    let mut width = ((original_w as f64 * scale).round() as usize).max(32);
    let mut height = ((original_h as f64 * scale).round() as usize).max(32);
    width = ((width / 32).max(1)) * 32;
    height = ((height / 32).max(1)) * 32;
    let resized = imageops::resize(
        source,
        width as u32,
        height as u32,
        imageops::FilterType::Triangle,
    );
    let plane = width * height;
    let mut tensor = vec![0.0; plane * 3];
    for y in 0..height {
        for x in 0..width {
            let pixel = resized.get_pixel(x as u32, y as u32).0;
            let index = y * width + x;
            // The official PP-OCRv5 mobile det configuration uses BGR input.
            tensor[index] = (pixel[2] as f32 / 255.0 - 0.485) / 0.229;
            tensor[plane + index] = (pixel[1] as f32 / 255.0 - 0.456) / 0.224;
            tensor[plane * 2 + index] = (pixel[0] as f32 / 255.0 - 0.406) / 0.225;
        }
    }
    (tensor, height, width)
}

fn decode_detection(
    shape: &[i64],
    values: &[f32],
    original_w: usize,
    original_h: usize,
) -> Vec<DetectedBox> {
    let (map_h, map_w) = if shape.len() >= 4 && shape[1] == 1 {
        (shape[shape.len() - 2], shape[shape.len() - 1])
    } else if shape.len() >= 3 {
        (shape[shape.len() - 2], shape[shape.len() - 1])
    } else {
        return Vec::new();
    };
    let map_h = map_h.max(1) as usize;
    let map_w = map_w.max(1) as usize;
    if values.len() < map_h * map_w {
        return Vec::new();
    }
    let mut visited = vec![false; map_h * map_w];
    let mut boxes = Vec::new();
    for y in 0..map_h {
        for x in 0..map_w {
            let start = y * map_w + x;
            if visited[start] || probability(values[start]) < DET_THRESHOLD {
                continue;
            }
            visited[start] = true;
            let mut stack = vec![(x, y)];
            let mut count = 0usize;
            let mut score_sum = 0.0f32;
            let (mut min_x, mut max_x, mut min_y, mut max_y) = (x, x, y, y);
            while let Some((cx, cy)) = stack.pop() {
                let value = probability(values[cy * map_w + cx]);
                count += 1;
                score_sum += value;
                min_x = min_x.min(cx);
                max_x = max_x.max(cx);
                min_y = min_y.min(cy);
                max_y = max_y.max(cy);
                for (nx, ny) in [
                    (cx.wrapping_sub(1), cy),
                    (cx + 1, cy),
                    (cx, cy.wrapping_sub(1)),
                    (cx, cy + 1),
                ] {
                    if nx >= map_w || ny >= map_h {
                        continue;
                    }
                    let index = ny * map_w + nx;
                    if !visited[index] && probability(values[index]) >= DET_THRESHOLD {
                        visited[index] = true;
                        stack.push((nx, ny));
                    }
                }
            }
            let score = score_sum / count.max(1) as f32;
            if count < 3 || score < DET_BOX_THRESHOLD {
                continue;
            }
            let scale_x = original_w as f64 / map_w as f64;
            let scale_y = original_h as f64 / map_h as f64;
            let mut left = min_x as f64 * scale_x;
            let mut top = min_y as f64 * scale_y;
            let mut right = (max_x + 1) as f64 * scale_x;
            let mut bottom = (max_y + 1) as f64 * scale_y;
            let expand_x = (right - left) * (DET_UNCLIP_RATIO as f64 - 1.0) / 2.0;
            let expand_y = (bottom - top) * (DET_UNCLIP_RATIO as f64 - 1.0) / 2.0;
            left = (left - expand_x).max(0.0);
            top = (top - expand_y).max(0.0);
            right = (right + expand_x).min(original_w as f64);
            bottom = (bottom + expand_y).min(original_h as f64);
            if right - left > 3.0 && bottom - top > 3.0 {
                boxes.push(DetectedBox {
                    rect: Rect {
                        x: left,
                        y: top,
                        width: right - left,
                        height: bottom - top,
                    },
                });
            }
        }
    }
    boxes.sort_by(|left, right| {
        left.rect
            .y
            .partial_cmp(&right.rect.y)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                left.rect
                    .x
                    .partial_cmp(&right.rect.x)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });
    boxes
}

fn probability(value: f32) -> f32 {
    if (0.0..=1.0).contains(&value) {
        value
    } else {
        1.0 / (1.0 + (-value).exp())
    }
}

fn make_recognition_crop(source: &RgbaImage, rect: Rect) -> Option<RecognitionCrop> {
    let left = rect.x.floor().max(0.0) as u32;
    let top = rect.y.floor().max(0.0) as u32;
    let right = (rect.x + rect.width).ceil().min(source.width() as f64) as u32;
    let bottom = (rect.y + rect.height).ceil().min(source.height() as f64) as u32;
    if right <= left || bottom <= top {
        return None;
    }
    let crop = imageops::crop_imm(source, left, top, right - left, bottom - top).to_image();
    let width = ((REC_HEIGHT as f64 * crop.width() as f64 / crop.height().max(1) as f64).ceil()
        as usize)
        .clamp(1, REC_MAX_WIDTH);
    let image = imageops::resize(
        &crop,
        width as u32,
        REC_HEIGHT as u32,
        imageops::FilterType::Triangle,
    );
    Some(RecognitionCrop { rect, image, width })
}

fn preprocess_recognition(crops: &[RecognitionCrop], max_width: usize) -> Vec<f32> {
    let plane = REC_HEIGHT * max_width;
    let mut tensor = vec![0.0; crops.len() * 3 * plane];
    for (batch, crop) in crops.iter().enumerate() {
        for y in 0..REC_HEIGHT {
            for x in 0..crop.width {
                let pixel = crop.image.get_pixel(x as u32, y as u32).0;
                let index = y * max_width + x;
                // The official PaddleOCR Android pipeline converts BGR crops to RGB and
                // normalizes recognition input to [-1, 1].
                tensor[batch * 3 * plane + index] = pixel[0] as f32 / 127.5 - 1.0;
                tensor[batch * 3 * plane + plane + index] = pixel[1] as f32 / 127.5 - 1.0;
                tensor[batch * 3 * plane + plane * 2 + index] = pixel[2] as f32 / 127.5 - 1.0;
            }
        }
    }
    tensor
}

fn decode_recognition(shape: &[i64], values: &[f32], characters: &[String]) -> Vec<(String, f32)> {
    if shape.len() != 3 {
        return Vec::new();
    }
    let batch = shape[0].max(0) as usize;
    let time_steps = shape[1].max(0) as usize;
    let classes = shape[2].max(0) as usize;
    if batch == 0 || time_steps == 0 || classes == 0 || values.len() < batch * time_steps * classes
    {
        return Vec::new();
    }
    (0..batch)
        .map(|batch_index| {
            let mut text = String::new();
            let mut confidence_sum = 0.0;
            let mut confidence_count = 0usize;
            let mut previous = 0usize;
            for time in 0..time_steps {
                let offset = (batch_index * time_steps + time) * classes;
                let (index, value) = values[offset..offset + classes]
                    .iter()
                    .copied()
                    .enumerate()
                    .max_by(|left, right| {
                        left.1
                            .partial_cmp(&right.1)
                            .unwrap_or(std::cmp::Ordering::Equal)
                    })
                    .unwrap_or((0, 0.0));
                if index != 0 && index != previous {
                    if let Some(character) = characters.get(index - 1) {
                        text.push_str(character);
                        confidence_sum += value;
                        confidence_count += 1;
                    }
                }
                previous = index;
            }
            let confidence = if confidence_count == 0 {
                0.0
            } else {
                confidence_sum / confidence_count as f32
            };
            (text, confidence)
        })
        .collect()
}

fn run_tensor<const N: usize>(
    session: &mut Session,
    data: Vec<f32>,
    shape: [usize; N],
) -> Result<(Vec<i64>, Vec<f32>), String> {
    let shape_i64 = shape
        .iter()
        .map(|dimension| *dimension as i64)
        .collect::<Vec<_>>();
    let input = Tensor::from_array((shape_i64, data))
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    let outputs = session
        .run(ort::inputs![input])
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    let output = &outputs[0];
    let (output_shape, output_values) = output
        .try_extract_tensor::<f32>()
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    Ok((output_shape.to_vec(), output_values.to_vec()))
}

fn empty_result(request: &OcrRequest, warning: &str) -> OcrResult {
    OcrResult {
        session_id: request.session_id.clone(),
        asset_id: request.asset_id.clone(),
        crop_revision: request.crop_revision,
        provider: "paddleocr-onnx".into(),
        backend: "onnxruntime-cpu".into(),
        model: "PP-OCRv5_mobile_det+PP-OCRv5_mobile_rec".into(),
        language: format!("{:?}", request.language),
        text: String::new(),
        lines: Vec::new(),
        elapsed_ms: 0.0,
        warnings: vec![warning.into()],
    }
}

fn parse_character_dict(config: &str) -> Result<Vec<String>, String> {
    let lines = config.replace("\r\n", "\n").replace('\r', "\n");
    let source = lines.lines().collect::<Vec<_>>();
    let post_process = source
        .iter()
        .position(|line| line.trim() == "PostProcess:")
        .ok_or_else(|| "SCREENSHOT_OCR_MODEL_INVALID: missing PostProcess".to_owned())?;
    let post_indent = leading_spaces(source[post_process]);
    let dict_line = source
        .iter()
        .enumerate()
        .skip(post_process + 1)
        .find(|(_, line)| leading_spaces(line) > post_indent && line.trim() == "character_dict:")
        .map(|(index, _)| index)
        .ok_or_else(|| "SCREENSHOT_OCR_MODEL_INVALID: missing character_dict".to_owned())?;
    let dict_indent = leading_spaces(source[dict_line]);
    let mut characters = Vec::new();
    for line in source.iter().skip(dict_line + 1) {
        let indent = leading_spaces(line);
        let content = line.trim();
        if content.is_empty() || content.starts_with('#') {
            continue;
        }
        if indent <= dict_indent && !content.starts_with('-') {
            break;
        }
        if let Some(value) = content.strip_prefix('-') {
            characters.push(parse_yaml_scalar(value.trim()));
        }
    }
    if characters.is_empty() {
        return Err("SCREENSHOT_OCR_MODEL_INVALID: empty character_dict".into());
    }
    if characters.last().map(String::as_str) != Some(" ") {
        characters.push(" ".into());
    }
    Ok(characters)
}

fn leading_spaces(value: &str) -> usize {
    value.bytes().take_while(|byte| *byte == b' ').count()
}

fn parse_yaml_scalar(value: &str) -> String {
    if value.len() >= 2 && value.starts_with('\'') && value.ends_with('\'') {
        return value[1..value.len() - 1].replace("''", "'");
    }
    if value.len() >= 2 && value.starts_with('"') && value.ends_with('"') {
        return value[1..value.len() - 1]
            .replace("\\\"", "\"")
            .replace("\\\\", "\\")
            .replace("\\n", "\n")
            .replace("\\r", "\r")
            .replace("\\t", "\t");
    }
    value.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_official_character_dictionary() {
        let dictionary = parse_character_dict(REC_CONFIG).expect("official dictionary parses");
        assert!(dictionary.len() > 18_000);
        assert_eq!(dictionary.last().map(String::as_str), Some(" "));
    }

    #[test]
    fn probability_accepts_model_probabilities_and_logits() {
        assert!((probability(0.8) - 0.8).abs() < f32::EPSILON);
        assert!((probability(0.0) - 0.0).abs() < f32::EPSILON);
        assert!(probability(4.0) > 0.9);
    }

    #[test]
    fn decodes_ctc_blank_and_repeated_indices() {
        let shape = [1, 4, 3];
        let values = [
            0.9, 0.1, 0.0, // blank
            0.1, 0.8, 0.1, // a
            0.1, 0.7, 0.2, // repeated a
            0.9, 0.1, 0.0, // blank
        ];
        let result = decode_recognition(&shape, &values, &["A".into(), "B".into()]);
        assert_eq!(result[0].0, "A");
        assert!(result[0].1 > 0.7);
    }

    #[test]
    #[ignore = "set GUYANTOOLS_OCR_SMOKE_IMAGE to run the bundled model on a real image"]
    fn runs_the_bundled_models_on_a_real_image() {
        let path = std::env::var("GUYANTOOLS_OCR_SMOKE_IMAGE")
            .expect("GUYANTOOLS_OCR_SMOKE_IMAGE must point to a PNG or JPEG");
        let image = image::open(path)
            .expect("OCR smoke image must decode")
            .to_rgba8();
        let pixels =
            crate::pixels::Pixels::clone_from_slice(image.as_raw(), image.width(), image.height());
        let request = OcrRequest {
            session_id: "smoke-session".into(),
            asset_id: "smoke-asset".into(),
            crop_revision: 1,
            pixels,
            language: guyantools_native_screenshot_contract::OcrLanguage::Auto,
            quality: guyantools_native_screenshot_contract::OcrQuality::Balanced,
            provider: guyantools_native_screenshot_contract::OcrProvider::PaddleocrOnnx,
        };
        let (result, metrics) =
            crate::ocr::recognize(request).expect("bundled PP-OCRv5 models should recognize");
        eprintln!(
            "PaddleOCR smoke text: {:?}, elapsedMs={}, metrics={metrics}",
            result.text, result.elapsed_ms
        );
        assert!(!result.text.trim().is_empty());
    }
}
