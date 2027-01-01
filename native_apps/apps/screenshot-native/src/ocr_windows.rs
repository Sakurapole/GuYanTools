#![cfg(windows)]

use crate::{ocr::OcrRequest, ocr_layout};
use guyantools_native_screenshot_contract::{OcrResult, OcrWord, Rect};
use image::{imageops, ImageBuffer, Rgba};
use windows::core::Interface;
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::Buffer;
use windows::Win32::System::WinRT::{
    IBufferByteAccess, RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED,
};

pub(crate) fn recognize(request: &OcrRequest) -> Result<OcrResult, String> {
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { RoUninitialize() }
        }
    }
    // This function runs on a fresh screenshot worker thread.
    unsafe { RoInitialize(RO_INIT_MULTITHREADED) }
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
    let _apartment = Apartment;

    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|error| format!("SCREENSHOT_OCR_LANGUAGE_UNAVAILABLE: {error}"))?;
    let limit = OcrEngine::MaxImageDimension()
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    let (bitmap, scale_x, scale_y) = software_bitmap(&request.pixels, limit)?;
    request.check_active()?;
    let operation = engine
        .RecognizeAsync(&bitmap)
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    let result = operation
        .join()
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;

    let lines_view = result
        .Lines()
        .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
    let mut words = Vec::new();
    for line_index in 0..lines_view.Size().unwrap_or(0) {
        let line = lines_view
            .GetAt(line_index)
            .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
        let words_view = line
            .Words()
            .map_err(|error| format!("SCREENSHOT_OCR_BACKEND_FAILED: {error}"))?;
        request.check_active()?;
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
                x: rect.X as f64 * scale_x,
                y: rect.Y as f64 * scale_y,
                width: rect.Width as f64 * scale_x,
                height: rect.Height as f64 * scale_y,
            };
            words.push(OcrWord {
                text,
                confidence: 1.0,
                rect,
            });
        }
    }
    // OcrResult.Text flattens line breaks and inserts a space between
    // individual Chinese words. Preserve the original geometry instead.
    let (lines, text) = ocr_layout::compose(words);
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

fn software_bitmap(
    pixels: &crate::pixels::Pixels,
    limit: u32,
) -> Result<(SoftwareBitmap, f64, f64), String> {
    let (w, h) = (pixels.width(), pixels.height());
    if w == 0 || h == 0 || limit == 0 {
        return Err("SCREENSHOT_OCR_BACKEND_FAILED: empty crop".into());
    }
    // Small UI text benefits from an extra sampling pass. Bound the working
    // image on large desktops and map all word boxes back to crop pixels.
    let scale = if w.max(h) > limit {
        limit as f64 / w.max(h) as f64
    } else if w.max(h) <= limit / 2 && u64::from(w) * u64::from(h) <= 350_000 {
        2.0
    } else {
        1.0
    };
    let width = ((w as f64 * scale).round() as u32).max(1);
    let height = ((h as f64 * scale).round() as u32).max(1);
    let resized;
    let rgba = if width == w && height == h {
        pixels.as_bytes()
    } else {
        let source = ImageBuffer::<Rgba<u8>, _>::from_raw(w, h, pixels.as_bytes())
            .ok_or_else(|| "SCREENSHOT_OCR_BACKEND_FAILED: invalid RGBA crop".to_owned())?;
        resized = imageops::resize(&source, width, height, imageops::FilterType::Triangle);
        resized.as_raw().as_slice()
    };
    let buffer = Buffer::Create(rgba.len() as u32)
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
    buffer
        .SetLength(rgba.len() as u32)
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
    let access: IBufferByteAccess = buffer
        .cast()
        .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
    unsafe {
        let destination = access
            .Buffer()
            .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
        // The WinRT buffer has exactly rgba.len() writable bytes and remains
        // alive here. Initialize each BGRA pixel without a second full image.
        let target = destination.cast::<[u8; 4]>();
        for (i, px) in rgba.as_chunks::<4>().0.iter().enumerate() {
            target.add(i).write([px[2], px[1], px[0], 255]);
        }
    }
    let bitmap = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
        &buffer,
        BitmapPixelFormat::Bgra8,
        width as i32,
        height as i32,
        BitmapAlphaMode::Ignore,
    )
    .map_err(|error| format!("SCREENSHOT_OCR_RUNTIME_LOAD_FAILED: {error}"))?;
    Ok((bitmap, w as f64 / width as f64, h as f64 / height as f64))
}
