use crate::pixels::Pixels;
use base64::Engine;
use image::{DynamicImage, ImageFormat, RgbaImage};
use std::io::Cursor;

pub(crate) fn encode_base64(
    pixels: &Pixels,
    format: &str,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<String, String> {
    let bytes = encode(pixels, format, width, height)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

pub(crate) fn encode(
    pixels: &Pixels,
    format: &str,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<Vec<u8>, String> {
    let width = width.unwrap_or(pixels.width());
    let height = height.unwrap_or(pixels.height());
    if !(1..=16_384).contains(&width) || !(1..=16_384).contains(&height) {
        return Err("SCREENSHOT_OUTPUT_SIZE_INVALID".into());
    }
    let image = RgbaImage::from_raw(pixels.width(), pixels.height(), pixels.as_bytes().to_vec())
        .ok_or_else(|| "SCREENSHOT_OUTPUT_IMAGE_INVALID".to_string())?;
    let image = if image.width() == width && image.height() == height {
        image
    } else {
        image::imageops::resize(&image, width, height, image::imageops::FilterType::Lanczos3)
    };
    let format = match format {
        "png" => ImageFormat::Png,
        "jpeg" | "jpg" => ImageFormat::Jpeg,
        "webp" => ImageFormat::WebP,
        "bmp" => ImageFormat::Bmp,
        _ => return Err("SCREENSHOT_FORMAT_INVALID".into()),
    };
    let mut output = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(image)
        .write_to(&mut output, format)
        .map_err(|error| format!("SCREENSHOT_ENCODE_FAILED: {error}"))?;
    Ok(output.into_inner())
}
