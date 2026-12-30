#![cfg(windows)]

use crate::ocr::OcrRequest;
use guyantools_native_screenshot_contract::{OcrLine, OcrResult, OcrWord, Rect};
use windows::core::Interface;
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::Buffer;
use windows::Win32::System::WinRT::{IBufferByteAccess, RoInitialize, RO_INIT_MULTITHREADED};

pub(crate) fn recognize(request: &OcrRequest) -> Result<OcrResult, String> {
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };

    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|error| format!("SCREENSHOT_OCR_LANGUAGE_UNAVAILABLE: {error}"))?;
    let bitmap = software_bitmap(&request.pixels)?;
    let operation = engine
        .RecognizeAsync(&bitmap)
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    let result = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?
        .block_on(async move { operation.await })
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;

    let lines_view = result
        .Lines()
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    let mut lines = Vec::with_capacity(lines_view.Size().unwrap_or(0) as usize);
    for line_index in 0..lines_view.Size().unwrap_or(0) {
        let line = lines_view
            .GetAt(line_index)
            .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
        let words_view = line
            .Words()
            .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
        let mut words = Vec::with_capacity(words_view.Size().unwrap_or(0) as usize);
        let mut bounds = None::<Rect>;
        for word_index in 0..words_view.Size().unwrap_or(0) {
            let word = words_view
                .GetAt(word_index)
                .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
            let rect = word
                .BoundingRect()
                .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
            let text = word
                .Text()
                .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?
                .to_string();
            let rect = Rect {
                x: rect.X as f64,
                y: rect.Y as f64,
                width: rect.Width as f64,
                height: rect.Height as f64,
            };
            bounds = Some(union(bounds, rect));
            words.push(OcrWord {
                text,
                confidence: 1.0,
                rect,
            });
        }
        let text = line
            .Text()
            .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?
            .to_string();
        if let Some(rect) = bounds {
            lines.push(OcrLine {
                text,
                confidence: 1.0,
                rect,
                words,
            });
        }
    }

    let text = result
        .Text()
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?
        .to_string();
    Ok(OcrResult {
        session_id: request.session_id.clone(),
        asset_id: request.asset_id.clone(),
        crop_revision: request.crop_revision,
        provider: "windows-media-ocr".into(),
        backend: "windows".into(),
        model: "system-language-resource".into(),
        language: format!("{:?}", request.language),
        text,
        lines,
        elapsed_ms: 0.0,
        warnings: vec![
            "Windows OCR confidence is not exposed by the system API and is reported as 1.0."
                .into(),
            format!("quality={:?}", request.quality),
        ],
    })
}

fn union(left: Option<Rect>, right: Rect) -> Rect {
    let Some(left) = left else { return right };
    let x = left.x.min(right.x);
    let y = left.y.min(right.y);
    let right_edge = (left.x + left.width).max(right.x + right.width);
    let bottom = (left.y + left.height).max(right.y + right.height);
    Rect {
        x,
        y,
        width: right_edge - x,
        height: bottom - y,
    }
}

fn software_bitmap(pixels: &crate::pixels::Pixels) -> Result<SoftwareBitmap, String> {
    let mut bgra = Vec::with_capacity(pixels.as_bytes().len());
    for rgba in pixels.as_bytes().chunks_exact(4) {
        bgra.extend_from_slice(&[rgba[2], rgba[1], rgba[0], 255]);
    }
    let buffer = Buffer::Create(bgra.len() as u32)
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
    buffer
        .SetLength(bgra.len() as u32)
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
    let access: IBufferByteAccess = buffer
        .cast()
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
    unsafe {
        let destination = access
            .Buffer()
            .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
        std::ptr::copy_nonoverlapping(bgra.as_ptr(), destination, bgra.len());
    }
    SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
        &buffer,
        BitmapPixelFormat::Bgra8,
        pixels.width() as i32,
        pixels.height() as i32,
        BitmapAlphaMode::Ignore,
    )
    .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))
}
