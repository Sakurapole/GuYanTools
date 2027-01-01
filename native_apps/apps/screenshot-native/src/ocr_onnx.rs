#![cfg(windows)]

use crate::{ocr::OcrRequest, ocr_image::Ink, ocr_layout};
use guyantools_native_screenshot_contract::{OcrQuality, OcrResult, OcrWord, Rect};
use image::{imageops, ImageBuffer, Rgba, RgbaImage};
use ort::{
    execution_providers::CPUExecutionProvider,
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
const TINY_MODEL: &[u8] = include_bytes!("../models/ocr/rec-tiny/inference.onnx");
const TINY_CONFIG: &str = include_str!("../models/ocr/rec-tiny/inference.yml");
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
// The CTC output has up to 18,710 floats per timestep. Limit the total
// padded image width as well as the number of crops in a batch.
const BATCH_WIDTH: usize = 1536;
const SESSION_IDLE_TIMEOUT: Duration = Duration::from_secs(60);
type Screenshot<'a> = ImageBuffer<Rgba<u8>, &'a [u8]>;

struct Recognizer {
    session: Session,
    characters: Vec<String>,
}
struct OnnxEngine {
    detector: Option<Session>,
    tiny: Option<Recognizer>,
    small: Option<Recognizer>,
    last_used: Instant,
}

struct RecognitionCrop {
    index: usize,
    rect: Rect,
    word: Option<std::ops::Range<usize>>,
    image: RgbaImage,
    width: usize,
}

#[derive(Debug)]
struct Prediction {
    text: String,
    confidence: f32,
    weakest: f32,
    weakest_at: usize,
    // Local x positions of the non-blank CTC labels before whitespace repair.
    positions: Vec<f64>,
}

static ENGINE: Mutex<Option<OnnxEngine>> = Mutex::new(None);
static RUNTIME_PATH: OnceLock<Result<PathBuf, String>> = OnceLock::new();

pub(crate) fn recognize(request: &OcrRequest) -> Result<OcrResult, String> {
    if request.pixels.width() == 0 || request.pixels.height() == 0 {
        return Err("SCREENSHOT_OCR_BACKEND_FAILED: empty crop".into());
    }
    let mut slot = ENGINE
        .lock()
        .map_err(|_| "SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: provider lock poisoned".to_owned())?;
    request.check_active()?;
    let mut keep = keep_sessions();
    if slot.is_none() {
        *slot = Some(OnnxEngine::load()?);
        if keep {
            keep = std::thread::Builder::new()
                .name("ocr-idle-release".into())
                .spawn(release_when_idle)
                .is_ok();
        }
    }
    let engine = slot.as_mut().expect("initialized engine");
    let result = engine.run(request);
    engine.last_used = Instant::now();
    if !keep {
        *slot = None;
    }
    result
}

// Exactly one sleeper for a warm engine. It expires even if the next OCR call
// never comes. Inference owns the same lock so an active batch cannot be evicted.
fn release_when_idle() {
    let mut delay = SESSION_IDLE_TIMEOUT;
    loop {
        std::thread::sleep(delay);
        let Ok(mut slot) = ENGINE.lock() else { return };
        let Some(engine) = slot.as_ref() else { return };
        delay = SESSION_IDLE_TIMEOUT.saturating_sub(engine.last_used.elapsed());
        if delay.is_zero() {
            *slot = None;
            return;
        }
    }
}

impl OnnxEngine {
    fn load() -> Result<Self, String> {
        let runtime = ensure_runtime_dll()?;
        ort::init_from(runtime.to_string_lossy().to_string())
            .with_name("guyantools-screenshot-ocr")
            .with_telemetry(false)
            .commit()
            .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
        Ok(Self {
            detector: None,
            tiny: None,
            small: None,
            last_used: Instant::now(),
        })
    }

    fn recognizer(&mut self, accurate: bool) -> Result<&mut Recognizer, String> {
        let (slot, model, config) = if accurate {
            (&mut self.small, REC_MODEL, REC_CONFIG)
        } else {
            (&mut self.tiny, TINY_MODEL, TINY_CONFIG)
        };
        if slot.is_none() {
            *slot = Some(Recognizer {
                session: build_session(model)?,
                characters: parse_character_dict(config)?,
            });
        }
        Ok(slot.as_mut().expect("initialized recognizer"))
    }

    fn detect(&mut self, source: &Screenshot<'_>) -> Result<Vec<Rect>, String> {
        if self.detector.is_none() {
            if !DET_CONFIG.contains("PP-OCRv5_mobile_det") {
                return Err("SCREENSHOT_OCR_MODEL_INVALID: detector mismatch".into());
            }
            self.detector = Some(build_session(DET_MODEL)?);
        }
        let (tensor, h, w) = preprocess_detection(source);
        run_tensor(
            self.detector.as_mut().unwrap(),
            tensor,
            [1, 3, h, w],
            |shape, values| {
                decode_detection(
                    shape,
                    values,
                    source.width() as usize,
                    source.height() as usize,
                )
            },
        )
    }

    fn run(&mut self, request: &OcrRequest) -> Result<OcrResult, String> {
        let pixels = &request.pixels;
        let source = Screenshot::from_raw(pixels.width(), pixels.height(), pixels.as_bytes())
            .ok_or_else(|| "SCREENSHOT_OCR_BACKEND_FAILED: invalid RGBA crop".to_owned())?;
        let (ink, mut rects) = match Ink::analyze(pixels) {
            Some((ink, r)) => (Some(ink), r),
            None => (None, self.detect(&source)?),
        };
        if rects.is_empty() {
            return Ok(empty_result(request, "PaddleOCR returned no text boxes"));
        }
        request.check_active()?;
        let mut words = ink
            .as_ref()
            .map(|i| i.split_markers(&mut rects))
            .unwrap_or_default();
        // Against a busy background, a few detector crops are cheaper to
        // recognize with the larger vocabulary once than to re-read twice.
        let accurate = request.quality == OcrQuality::Accurate
            || (ink.is_none() && rects.len() <= REC_BATCH_SIZE);
        let mut predictions: Vec<Option<Prediction>> = (0..rects.len()).map(|_| None).collect();
        let mut indices: Vec<usize> = (0..rects.len()).collect();
        // Process similar widths together, then restore the original geometry.
        indices.sort_unstable_by_key(|&i| {
            recognition_width(padded(rects[i], &source, ink.is_some(), false))
        });
        recognize_regions(
            self.recognizer(accurate)?,
            request,
            &source,
            &rects,
            &indices,
            ink.as_ref(),
            &mut predictions,
        )?;
        let mut model = if accurate {
            "PP-OCRv6_small_rec"
        } else {
            "PP-OCRv6_tiny_rec"
        };
        let mut warnings = Vec::new();
        if request.quality != OcrQuality::Fast {
            let review = |i: usize| {
                predictions[i].as_ref().is_none_or(|p| {
                    if accurate {
                        ink.is_some() && p.ambiguous_ascii()
                    } else {
                        p.needs_review()
                    }
                })
            };
            // A short passage can contain a mix of common and rare characters.
            // Prefer a consistent script when more than one line is uncertain.
            if accurate || indices.len() > 8 || indices.iter().filter(|&&i| review(i)).count() < 2 {
                indices.retain(|&i| review(i));
            }
            if !indices.is_empty() {
                request.check_active()?;
                let review = self.recognizer(true).and_then(|rec| {
                    recognize_regions(
                        rec,
                        request,
                        &source,
                        &rects,
                        &indices,
                        ink.as_ref(),
                        &mut predictions,
                    )
                });
                if review.is_err() {
                    request.check_active()?;
                    warnings.push("SCREENSHOT_OCR_REVIEW_UNAVAILABLE".into());
                } else if !accurate {
                    model = "PP-OCRv6_tiny_rec+PP-OCRv6_small_rec"
                }
            }
        }
        let code = predictions
            .iter()
            .flatten()
            .any(|p| p.text.trim_end().ends_with('{'))
            && predictions
                .iter()
                .flatten()
                .any(|p| p.text.trim_start().starts_with('}'));
        for (rect, p) in rects.into_iter().zip(predictions) {
            let Some(mut p) = p else { continue };
            if p.text.trim().is_empty() || p.confidence < 0.60 {
                continue;
            }
            if code && p.text.contains(['：', '，']) {
                p.text = ocr_layout::code_delimiters(&p.text);
            }
            let text = if let Some(ink) = &ink {
                ink.restore_spacing(rect, &p.text, &p.positions)
            } else {
                p.text.trim().to_owned()
            };
            words.push(OcrWord {
                text,
                confidence: p.confidence,
                rect,
            });
        }
        let (lines, text) = ocr_layout::compose(words);
        Ok(OcrResult {
            session_id: request.session_id.clone(),
            asset_id: request.asset_id.clone(),
            crop_revision: request.crop_revision,
            provider: "paddleocr-onnx".into(),
            backend: "onnxruntime-cpu".into(),
            model: if ink.is_some() {
                model.into()
            } else {
                format!("PP-OCRv5_mobile_det+{model}")
            },
            language: format!("{:?}", request.language),
            text,
            lines,
            elapsed_ms: 0.,
            warnings,
        })
    }
}

impl Prediction {
    // Keep a high-confidence long line intact when only one region needs a
    // second look. Choose a whole word in Latin text and include surrounding
    // characters in continuous Han text. All offsets here count characters.
    fn focus_word(&self, ink: &Ink, rect: Rect) -> Option<(Rect, std::ops::Range<usize>)> {
        let len = self.positions.len();
        if len < 48
            || self.confidence < 0.96
            || self.weakest >= 0.80
            || self.text.contains(['囗', '□', '�'])
        {
            return None;
        }
        let i = self.weakest_at;
        let ascii = self.text.is_ascii();
        let range = if ascii {
            let start = self.text[..i].rfind(' ').map_or(0, |x| x + 1);
            let end = self.text[i..].find(' ').map_or(self.text.len(), |x| i + x);
            start..end
        } else if self.text.chars().any(ocr_layout::han) {
            i.saturating_sub(5)..(i + 6).min(len)
        } else {
            return None;
        };
        if !(2..=24).contains(&range.len()) {
            return None;
        }
        Some((
            ink.isolate_word(rect, &self.positions, &range, ascii)?,
            range,
        ))
    }

    fn apply_word(&mut self, range: std::ops::Range<usize>, review: &Self) {
        if review.weakest < 0.85 || review.confidence < 0.93 {
            return;
        }
        let word: Vec<_> = review.text.trim().chars().collect();
        if word.len() != range.len() {
            return;
        }
        // Accept only a single unambiguous correction. A partial reading can
        // never change the positions, spaces or other parts of the line.
        let at = self.weakest_at - range.start;
        let mut original: Vec<_> = self.text.chars().collect();
        let old = &original[range];
        if old[..at] == word[..at] && old[at + 1..] == word[at + 1..] && !word[at].is_whitespace() {
            original[self.weakest_at] = word[at];
            self.text = original.into_iter().collect();
        }
    }

    // Re-read uncertain identifiers at a different scale. Do not silently
    // turn every 0 into O, or every 1 into a lowercase L.
    fn ambiguous_ascii(&self) -> bool {
        self.weakest < 0.80
            && self.text.is_ascii()
            && self.text.contains(['0', 'O', '1', 'l', 'I', '|'])
    }

    fn needs_review(&self) -> bool {
        self.weakest < 0.70
            || self.ambiguous_ascii()
            || self.confidence < 0.90
            || self.text.contains(['囗', '□', '�'])
            || (self.text.chars().any(ocr_layout::han)
                && (self.confidence < 0.97
                    || self.text.contains(['「', '」', '“', '”'])
                    || self
                        .text
                        .chars()
                        .zip(self.text.chars().skip(1))
                        .any(|(l, r)| ocr_layout::han(l) && matches!(r, ':' | '!' | '?'))))
    }
}

fn keep_sessions() -> bool {
    std::env::var("GUYANTOOLS_SCREENSHOT_OCR_KEEP_SESSIONS")
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(true)
}

fn build_session(model: &[u8]) -> Result<Session, String> {
    let threads = std::thread::available_parallelism()
        .map(|n| n.get().min(4))
        .unwrap_or(2);
    let load = |error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}");
    Session::builder()
        .map_err(load)?
        .with_optimization_level(GraphOptimizationLevel::Level2)
        .map_err(load)?
        .with_intra_threads(threads)
        .map_err(load)?
        .with_inter_threads(1)
        .map_err(load)?
        // Dynamic widths must not pin the largest screenshot's allocations.
        .with_memory_pattern(false)
        .map_err(load)?
        .with_execution_providers([CPUExecutionProvider::default()
            .with_arena_allocator(false)
            .build()])
        .map_err(load)?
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

fn preprocess_detection(source: &Screenshot<'_>) -> (Vec<f32>, usize, usize) {
    let original_w = source.width() as usize;
    let original_h = source.height() as usize;
    let scale = (DET_LIMIT_SIDE as f64 / original_w.max(original_h) as f64).min(1.0);
    let mut width = ((original_w as f64 * scale).round() as usize).max(32);
    let mut height = ((original_h as f64 * scale).round() as usize).max(32);
    width = (((width + 16) / 32).max(1)) * 32;
    height = (((height + 16) / 32).max(1)) * 32;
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
) -> Vec<Rect> {
    let [.., map_h, map_w] = *shape else {
        return vec![];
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
            // DB unclips by area / perimeter. Scaling a long rectangle's
            // width by 1.5 captured neighboring cells and clipped the glyphs.
            let (w, h) = (right - left, bottom - top);
            let margin = w * h * DET_UNCLIP_RATIO as f64 / (2. * (w + h));
            left = (left - margin).max(0.0);
            top = (top - margin).max(0.0);
            right = (right + margin).min(original_w as f64);
            bottom = (bottom + margin).min(original_h as f64);
            if right - left > 3.0 && bottom - top > 3.0 {
                boxes.push(Rect {
                    x: left,
                    y: top,
                    width: right - left,
                    height: bottom - top,
                });
            }
        }
    }
    boxes
}

fn probability(value: f32) -> f32 {
    if (0.0..=1.0).contains(&value) {
        value
    } else {
        1.0 / (1.0 + (-value).exp())
    }
}

fn padded(rect: Rect, source: &Screenshot<'_>, tight: bool, zoom: bool) -> Rect {
    let ratio = if zoom { 0.10 } else { 0.16 };
    let margin = if tight {
        (rect.height * ratio).round().max(1.)
    } else {
        0.
    };
    let x = (rect.x.floor() - margin).max(0.);
    let y = (rect.y.floor() - margin).max(0.);
    let right = (rect.x + rect.width + margin)
        .ceil()
        .min(source.width() as f64);
    let bottom = (rect.y + rect.height + margin)
        .ceil()
        .min(source.height() as f64);
    Rect {
        x,
        y,
        width: right - x,
        height: bottom - y,
    }
}
fn recognition_width(rect: Rect) -> usize {
    ((REC_HEIGHT as f64 * rect.width / rect.height).ceil() as usize).clamp(8, REC_MAX_WIDTH)
}

fn recognize_regions(
    rec: &mut Recognizer,
    request: &OcrRequest,
    source: &Screenshot<'_>,
    rects: &[Rect],
    mut indices: &[usize],
    ink: Option<&Ink>,
    predictions: &mut [Option<Prediction>],
) -> Result<(), String> {
    while !indices.is_empty() {
        request.check_active()?;
        let mut crops = Vec::with_capacity(REC_BATCH_SIZE);
        let mut max_width = 0;
        for &index in indices.iter().take(REC_BATCH_SIZE) {
            let prior = predictions[index].as_ref();
            let focus = prior
                .zip(ink)
                .and_then(|(p, mask)| p.focus_word(mask, rects[index]));
            let zoom = focus.is_none() && prior.is_some_and(Prediction::ambiguous_ascii);
            let region = focus.as_ref().map_or(rects[index], |(r, _)| *r);
            let rect = padded(region, source, ink.is_some(), zoom);
            let width = recognition_width(rect);
            // The V6 profiles start at 160 columns. Short labels, including
            // single braces, need neutral right padding to keep that context.
            let aligned = width.next_multiple_of(8).max(160);
            if !crops.is_empty()
                && (aligned.max(max_width) * (crops.len() + 1) > BATCH_WIDTH
                    || aligned > max_width * 3 / 2
                    || max_width > aligned * 3 / 2)
            {
                break;
            }
            max_width = max_width.max(aligned);
            let crop = imageops::crop_imm(
                source,
                rect.x as u32,
                rect.y as u32,
                rect.width as u32,
                rect.height as u32,
            );
            let image = imageops::resize(
                &*crop,
                width as u32,
                REC_HEIGHT as u32,
                imageops::FilterType::Triangle,
            );
            crops.push(RecognitionCrop {
                index,
                rect,
                word: focus.map(|(_, word)| word),
                width,
                image,
            });
        }
        indices = &indices[crops.len()..];
        let data = preprocess_recognition(&crops, max_width);
        let decoded = run_tensor(
            &mut rec.session,
            data,
            [crops.len(), 3, REC_HEIGHT, max_width],
            |shape, values| decode_recognition(shape, values, &rec.characters),
        )?;
        if decoded.len() != crops.len() {
            return Err("SCREENSHOT_OCR_MODEL_INVALID: CTC output shape".into());
        }
        for (crop, mut p) in crops.into_iter().zip(decoded) {
            if let Some(word) = crop.word {
                if let Some(first) = &mut predictions[crop.index] {
                    first.apply_word(word, &p)
                }
                continue;
            }
            for x in &mut p.positions {
                *x = crop.rect.x - rects[crop.index].x
                    + *x * (max_width as f64 / crop.width as f64) * crop.rect.width;
            }
            if let Some(first) = &predictions[crop.index] {
                if p.text.is_empty()
                    || p.confidence + 0.12 < first.confidence
                    || (request.quality == OcrQuality::Accurate && p.confidence < first.confidence)
                {
                    continue;
                }
            }
            predictions[crop.index] = Some(p);
        }
    }
    Ok(())
}

fn preprocess_recognition(crops: &[RecognitionCrop], max_width: usize) -> Vec<f32> {
    let plane = REC_HEIGHT * max_width;
    let mut data = vec![0.; crops.len() * 3 * plane];
    for (batch, crop) in crops.iter().enumerate() {
        let base = batch * 3 * plane;
        for (y, row) in crop.image.rows().enumerate() {
            for (x, pixel) in row.enumerate() {
                let i = base + y * max_width + x;
                // Both official recognizer configs specify BGR.
                data[i] = pixel[2] as f32 / 127.5 - 1.;
                data[i + plane] = pixel[1] as f32 / 127.5 - 1.;
                data[i + 2 * plane] = pixel[0] as f32 / 127.5 - 1.;
            }
        }
    }
    data
}

fn decode_recognition(shape: &[i64], values: &[f32], characters: &[String]) -> Vec<Prediction> {
    let &[batch, steps, classes] = shape else {
        return vec![];
    };
    if batch <= 0 || steps <= 0 || classes != characters.len() as i64 + 1 {
        return vec![];
    }
    let (batch, steps, classes) = (batch as usize, steps as usize, classes as usize);
    if batch
        .checked_mul(steps)
        .and_then(|x| x.checked_mul(classes))
        != Some(values.len())
    {
        return vec![];
    }
    let mut out = Vec::with_capacity(batch);
    for item in values.chunks_exact(steps * classes) {
        let mut text = String::new();
        let mut positions = Vec::new();
        let mut weakest = 1f32;
        let mut weakest_at = 0;
        let mut sum = 0.;
        let mut n = 0;
        let mut last = 0;
        for (t, probs) in item.chunks_exact(classes).enumerate() {
            // The bundled recognizers return softmax probabilities. A blank
            // above one half already wins against every other class.
            if probs[0] > 0.5 {
                last = 0;
                continue;
            }
            let mut index = 0;
            let mut best = probs[0];
            for (i, &v) in probs.iter().enumerate().skip(1) {
                if v > best {
                    index = i;
                    best = v;
                }
            }
            if index != 0 && index != last {
                let token = &characters[index - 1];
                text.push_str(token);
                for _ in token.chars() {
                    positions.push(t as f64 / steps as f64)
                }
                if !token.trim().is_empty() {
                    sum += best;
                    if best < weakest {
                        weakest = best;
                        weakest_at = positions.len() - 1;
                    }
                    n += 1;
                }
            }
            last = index;
        }
        out.push(Prediction {
            text,
            confidence: sum / (n.max(1) as f32),
            weakest,
            weakest_at,
            positions,
        });
    }
    out
}

fn run_tensor<T>(
    session: &mut Session,
    data: Vec<f32>,
    shape: [usize; 4],
    decode: impl FnOnce(&[i64], &[f32]) -> T,
) -> Result<T, String> {
    let input = Tensor::from_array((shape, data))
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    let outputs = session
        .run(ort::inputs![input])
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    // Decode the borrowed output while the session is alive. Copying the whole
    // vocabulary tensor doubled peak storage for long lines.
    let (shape, values) = outputs[0]
        .try_extract_tensor::<f32>()
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    Ok(decode(shape, values))
}

fn empty_result(request: &OcrRequest, warning: &str) -> OcrResult {
    OcrResult {
        session_id: request.session_id.clone(),
        asset_id: request.asset_id.clone(),
        crop_revision: request.crop_revision,
        provider: "paddleocr-onnx".into(),
        backend: "onnxruntime-cpu".into(),
        model: "PP-OCRv5_mobile_det".into(),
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
        let content = line.trim_ascii();
        if content.is_empty() || content.starts_with('#') {
            continue;
        }
        if indent <= dict_indent && !content.starts_with('-') {
            break;
        }
        if let Some(value) = content.strip_prefix('-') {
            characters.push(parse_yaml_scalar(value.trim_ascii()));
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
        assert_eq!(dictionary.len(), 18709);
        let tiny = parse_character_dict(TINY_CONFIG).unwrap();
        assert_eq!(tiny.len(), 6905);
        for chars in [&tiny, &dictionary] {
            assert!(chars.iter().any(|c| c == "　"));
            assert!(!chars.iter().any(|c| c.is_empty()));
        }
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
        assert_eq!(result[0].text, "A");
        assert!(result[0].confidence > 0.7);
        assert!(decode_recognition(&shape, &values, &["A".into()]).is_empty());
        let output = decode_recognition(
            &[1, 3, 3],
            &[0., 1., 0., 1., 0., 0., 0., 1., 0.],
            &["口".into(), "□".into()],
        );
        assert_eq!(output[0].text, "口口");
    }

    #[test]
    fn local_review_needs_matching_neighbors_and_confident_characters() {
        fn prediction(text: &str, weakest_at: usize, weakest: f32) -> Prediction {
            Prediction {
                text: text.into(),
                positions: vec![0.; text.chars().count()],
                confidence: 0.99,
                weakest_at,
                weakest,
            }
        }
        let mut line = prediction("a  F0RM b", 4, 0.52);
        line.apply_word(3..7, &prediction("FORM", 1, 0.60));
        line.apply_word(3..7, &prediction("FORT", 1, 0.99));
        line.apply_word(3..7, &prediction("FOR", 1, 0.99));
        assert_eq!(line.text, "a  F0RM b");
        line.apply_word(3..7, &prediction("FORM", 1, 0.99));
        assert_eq!(line.text, "a  FORM b");

        let mut mixed = prediction("中文：窗囗和接口", 4, 0.61);
        mixed.apply_word(3..8, &prediction("窗口和接口", 1, 0.98));
        assert_eq!(mixed.text, "中文：窗口和接口");
    }

    #[test]
    fn text_detector_adds_context_without_swallowing_the_next_column() {
        let mut scores = vec![0.; 240 * 64];
        for y in 20..30 {
            scores[y * 240 + 10..y * 240 + 145].fill(0.95);
            scores[y * 240 + 165..y * 240 + 215].fill(0.95);
        }
        let boxes = decode_detection(&[1, 1, 64, 240], &scores, 240, 64);
        assert_eq!(boxes.len(), 2);
        assert!(boxes[0].height >= 22.);
        assert!(boxes[0].x + boxes[0].width < boxes[1].x);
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
            cancelled: Default::default(),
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
