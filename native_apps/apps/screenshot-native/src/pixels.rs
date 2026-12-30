use crate::annotation_renderer::render_annotations_on_rgba;
use guyantools_native_screenshot_contract::{Annotation, Rect};
use serde::{Deserialize, Serialize};
use std::sync::mpsc;
use std::time::Instant;

pub type Pixels = slint::SharedPixelBuffer<slint::Rgba8Pixel>;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Background {
    pub display_id: i64,
    pub logical_bounds: Rect,
    pub origin_x: i32,
    pub origin_y: i32,
    pub width: u32,
    pub height: u32,
    pub stride: u32,
    pub byte_size: usize,
    pub pixel_format: String,
    pub mapping_name: String,
}

impl Background {
    pub fn validate(&self) -> Result<(), String> {
        let suffix = self
            .mapping_name
            .strip_prefix(r"Local\GuYanTools.Screenshot.")
            .unwrap_or_default();
        if suffix.len() != 36
            || !suffix.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
            || !self.logical_bounds.is_valid()
            || self.pixel_format != "bgra8"
            || !(1..=16384).contains(&self.width)
            || !(1..=16384).contains(&self.height)
            || self.stride != self.width * 4
            || self.byte_size != (self.stride * self.height) as usize
        {
            return Err("SCREENSHOT_SHARED_FRAME_INVALID".into());
        }
        Ok(())
    }

    #[cfg(windows)]
    fn load(&self) -> Result<Pixels, String> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows_sys::Win32::System::Memory::{
            MapViewOfFile, OpenFileMappingW, UnmapViewOfFile, FILE_MAP_READ,
            MEMORY_MAPPED_VIEW_ADDRESS,
        };
        struct View(MEMORY_MAPPED_VIEW_ADDRESS);
        impl Drop for View {
            fn drop(&mut self) {
                unsafe {
                    UnmapViewOfFile(self.0);
                }
            }
        }
        self.validate()?;
        let name: Vec<_> = self.mapping_name.encode_utf16().chain([0]).collect();
        let raw = unsafe { OpenFileMappingW(FILE_MAP_READ, 0, name.as_ptr()) };
        if raw.is_null() {
            return Err("SCREENSHOT_MAPPING_OPEN_FAILED".into());
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        let view =
            unsafe { MapViewOfFile(handle.as_raw_handle(), FILE_MAP_READ, 0, 0, self.byte_size) };
        if view.Value.is_null() {
            return Err("SCREENSHOT_MAPPING_READ_FAILED".into());
        }
        let view = View(view);
        // MapViewOfFile validated the exact span. Neither a pointer nor a mapped slice escapes.
        let data = unsafe { std::slice::from_raw_parts(view.0.Value.cast::<u8>(), self.byte_size) };
        Ok(to_rgba(data, self.width, self.height))
    }
    #[cfg(not(windows))]
    fn load(&self) -> Result<Pixels, String> {
        Err("NATIVE_SCREEN_CAPTURE_UNSUPPORTED".into())
    }

    pub fn crop_pixels(&self, crop: Crop) -> Result<Pixels, String> {
        let frame = self.load()?;
        crop.apply(&frame)
    }
}

// Build the actual Slint buffer on the worker. The GDI alpha channel is undefined.
pub(crate) fn to_rgba(data: &[u8], width: u32, height: u32) -> Pixels {
    let mut pixels = Pixels::clone_from_slice(data, width, height);
    for p in pixels.make_mut_bytes().as_chunks_mut::<4>().0 {
        p.swap(0, 2);
        p[3] = 255;
    }
    pixels
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Crop {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}
impl Crop {
    pub fn from_local(r: Rect, bg: &Background) -> Option<Self> {
        let sx = bg.width as f64 / bg.logical_bounds.width;
        let sy = bg.height as f64 / bg.logical_bounds.height;
        if !r.is_valid() {
            return None;
        }
        // Slint reports logical pointer coordinates as f32. At a fractional DPI,
        // an integer device pixel can round to either side of its true position.
        // Remove only that noise before applying the enclosing crop.
        let tolerance = f64::from(f32::EPSILON) * f64::from(bg.width.max(bg.height));
        let snap = |value: f64| {
            let pixel = value.round();
            if (value - pixel).abs() <= tolerance {
                pixel
            } else {
                value
            }
        };
        let x = snap(r.x * sx).floor().max(0.) as u32;
        let y = snap(r.y * sy).floor().max(0.) as u32;
        let right = snap((r.x + r.width) * sx).ceil().min(bg.width as f64) as u32;
        let bottom = snap((r.y + r.height) * sy).ceil().min(bg.height as f64) as u32;
        if right <= x || bottom <= y {
            return None;
        }
        Some(Self {
            x,
            y,
            width: right - x,
            height: bottom - y,
        })
    }
    fn apply(self, frame: &Pixels) -> Result<Pixels, String> {
        let Self {
            x,
            y,
            width,
            height,
        } = self;
        if x >= frame.width()
            || y >= frame.height()
            || width == 0
            || height == 0
            || width > frame.width() - x
            || height > frame.height() - y
        {
            return Err("SCREENSHOT_BOUNDS_INVALID".into());
        }
        if width == frame.width() && height == frame.height() {
            return Ok(frame.clone());
        }
        let mut out = Pixels::new(width, height);
        let mut rows = frame
            .as_bytes()
            .chunks_exact(frame.width() as usize * 4)
            .skip(y as usize);
        for dest in out.make_mut_bytes().chunks_exact_mut(width as usize * 4) {
            let row = rows.next().ok_or("SCREENSHOT_BOUNDS_INVALID")?;
            dest.copy_from_slice(&row[x as usize * 4..(x + width) as usize * 4]);
        }
        Ok(out)
    }
}

pub enum Job {
    Crop(u64, Crop),
    Preview(u64, Vec<Annotation>),
    FrostedBackdrop,
    BeginSave(Vec<Annotation>),
    SavePreview(u64, SavePreview),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct SavePreview {
    pub original: bool,
    pub width: u32,
    pub height: u32,
}

pub enum ImageUpdate {
    Background(Pixels, f64),
    Cropped(u64, Crop, Pixels),
    Preview(u64, Pixels),
    FrostedBackdrop(Pixels),
    SavePreview(u64, Pixels),
}

// One FIFO per session: even a mouse-up before the first texture is available is retained.
// Dropping the UI's sole sender ends the worker and releases its buffers.
pub fn start(
    bg: Background,
    publish: impl Fn(Result<ImageUpdate, String>) + Send + 'static,
) -> Result<mpsc::Sender<Job>, String> {
    let (tx, rx) = mpsc::channel();
    std::thread::Builder::new()
        .name("screenshot-pixels".into())
        .spawn(move || {
            let started = Instant::now();
            let result = bg.load().and_then(|frame| {
                publish(Ok(ImageUpdate::Background(
                    frame.clone(),
                    started.elapsed().as_secs_f64() * 1000.,
                )));
                process_jobs(frame, rx, |image| publish(Ok(image)))
            });
            if let Err(error) = result {
                publish(Err(error));
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(tx)
}

fn process_jobs(
    frame: Pixels,
    rx: mpsc::Receiver<Job>,
    publish: impl Fn(ImageUpdate),
) -> Result<(), String> {
    let mut frame = Some(frame);
    let mut base = None;
    let mut pending_preview: Option<(u64, Vec<Annotation>)> = None;
    let mut save_original = None;
    let mut save_edited = None;
    let mut backdrop_ready = false;
    let mut backdrop_source = None;

    loop {
        let first = match rx.recv() {
            Ok(job) => job,
            Err(_) => return Ok(()),
        };

        // Coalesce the burst generated by a mouse move. A crop is still
        // processed before the newest preview, so a resize cannot display an
        // annotation over pixels from the previous selection.
        let mut latest_crop: Option<(u64, Crop)> = None;
        let mut latest_preview: Option<(u64, Vec<Annotation>)> = None;
        let mut begin_save = None;
        let mut save_preview = None;
        let mut needs_backdrop = false;
        let mut absorb = |job: Job| match job {
            Job::Crop(revision, region) => latest_crop = Some((revision, region)),
            Job::Preview(epoch, annotations) => latest_preview = Some((epoch, annotations)),
            Job::FrostedBackdrop => needs_backdrop = true,
            Job::BeginSave(annotations) => begin_save = Some(annotations),
            Job::SavePreview(revision, request) => save_preview = Some((revision, request)),
        };
        absorb(first);
        for job in rx.try_iter() {
            absorb(job);
        }

        if let Some((revision, region)) = latest_crop {
            let snapshot = frame.as_ref().ok_or("SCREENSHOT_ASSET_INVALID")?;
            let cropped = region.apply(snapshot)?;
            base = Some(cropped.clone());
            publish(ImageUpdate::Cropped(revision, region, cropped));
        }

        if needs_backdrop && !backdrop_ready {
            if let Some(miniature) = backdrop_source
                .take()
                .or_else(|| frame.as_ref().map(backdrop_thumbnail))
            {
                backdrop_ready = true;
                let blurred = image::imageops::blur(&miniature, 2.0);
                publish(ImageUpdate::FrostedBackdrop(Pixels::clone_from_slice(
                    blurred.as_raw(),
                    blurred.width(),
                    blurred.height(),
                )));
            }
        }

        if let Some(annotations) = begin_save {
            let original = base.take().ok_or("SCREENSHOT_ASSET_INVALID")?;
            let edited = annotated_pixels(&original, &annotations)?;
            save_original = Some(original);
            save_edited = Some(edited);
            pending_preview = None;
            // Keep only a thumbnail if we haven't blurred the frame yet. A
            // material switch while saving must not use the selected crop as
            // a backdrop or keep the full display resident.
            if !backdrop_ready {
                backdrop_source = frame.as_ref().map(backdrop_thumbnail);
            }
            frame.take();
        }
        if let Some((revision, request)) = save_preview {
            let source = if request.original {
                &save_original
            } else {
                &save_edited
            };
            if let Some(source) = source {
                publish(ImageUpdate::SavePreview(
                    revision,
                    resample_preview(source, request.width, request.height),
                ));
            }
        }
        if save_original.is_some() {
            continue;
        }

        if latest_preview.is_some() {
            pending_preview = latest_preview;
        }
        let Some((epoch, annotations)) = pending_preview.take() else {
            continue;
        };
        let Some(base_pixels) = &base else {
            pending_preview = Some((epoch, annotations));
            continue;
        };
        publish(ImageUpdate::Preview(
            epoch,
            annotated_pixels(base_pixels, &annotations)?,
        ));
    }
}

fn annotated_pixels(base: &Pixels, annotations: &[Annotation]) -> Result<Pixels, String> {
    let mut out = base.clone();
    if !annotations.is_empty() {
        render_annotations_on_rgba(
            out.make_mut_bytes(),
            base.width(),
            base.height(),
            annotations,
        )?;
    }
    Ok(out)
}

fn backdrop_thumbnail(source: &Pixels) -> image::RgbaImage {
    // Work on a small copy of the *frozen* desktop; no readback or repeated
    // sampling when the selection and the toolbar move around.
    let ratio = 384.0 / f64::from(source.width().max(source.height()).max(384));
    let width = (f64::from(source.width()) * ratio).round().max(1.0) as u32;
    let height = (f64::from(source.height()) * ratio).round().max(1.0) as u32;
    let src = source.as_slice();
    let src_width = source.width() as usize;
    let src_height = source.height() as usize;
    image::RgbaImage::from_fn(width, height, |x, y| {
        let x = (2 * x as usize + 1) * src_width / (2 * width as usize);
        let y = (2 * y as usize + 1) * src_height / (2 * height as usize);
        let p = src[y * src_width + x];
        image::Rgba([p.r, p.g, p.b, 255])
    })
}

pub(crate) fn resample_preview(source: &Pixels, width: u32, height: u32) -> Pixels {
    if (source.width(), source.height()) == (width, height) {
        return source.clone();
    }
    // The pinned software renderer uses point sampling for textures. Filtering
    // once to the device-pixel display size prevents it from dropping thin lines.
    let image = image::ImageBuffer::<image::Rgba<u8>, _>::from_raw(
        source.width(),
        source.height(),
        source.as_bytes(),
    )
    .expect("Slint RGBA buffer dimensions match its backing data");
    use image::imageops::{resize, FilterType::Lanczos3};
    let scaled = if width < image.width() && height > image.height() {
        // The resizer allocates a source-width by new-height intermediate.
        // Shrink the other axis first when the user enters very different scales.
        let narrow = resize(&image, width, image.height(), Lanczos3);
        resize(&narrow, width, height, Lanczos3)
    } else {
        resize(&image, width, height, Lanczos3)
    };
    Pixels::clone_from_slice(scaled.as_raw(), width, height)
}

#[cfg(test)]
#[test]
fn preview_filters_thin_lines_at_fit_and_preserves_every_pixel_at_one_to_one() {
    let mut source = Pixels::new(80, 48);
    for (index, pixel) in source.make_mut_slice().iter_mut().enumerate() {
        let value = if index % 2 == 0 { 0 } else { 255 };
        *pixel = slint::Rgba8Pixel {
            r: value,
            g: value,
            b: value,
            a: 255,
        };
    }
    let fit = resample_preview(&source, 40, 24);
    // At 50%, point sampling would pick just one column from every pair.
    assert!((120..=135).contains(&fit.as_slice()[12 * 40 + 20].r));
    assert_eq!(
        resample_preview(&source, 80, 48).as_bytes(),
        source.as_bytes()
    );
}

#[cfg(test)]
#[test]
fn save_material_switch_uses_the_display_thumbnail_not_the_selected_crop() {
    let mut frame = Pixels::new(1200, 600);
    let green = slint::Rgba8Pixel::new(20, 180, 70, 255);
    for row in frame.make_mut_slice().as_chunks_mut::<1200>().0 {
        row[..600].fill(green);
        row[600..].fill(slint::Rgba8Pixel::new(50, 80, 200, 255));
    }
    let (jobs, rx) = mpsc::channel();
    let (publish, updates) = mpsc::channel();
    let worker = std::thread::spawn(move || {
        process_jobs(frame, rx, |update| {
            publish.send(update).unwrap();
        })
    });
    let receive = || {
        updates
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap()
    };
    jobs.send(Job::Crop(
        1,
        Crop {
            x: 20,
            y: 20,
            width: 80,
            height: 60,
        },
    ))
    .unwrap();
    assert!(matches!(receive(), ImageUpdate::Cropped(1, _, _)));
    jobs.send(Job::BeginSave(Vec::new())).unwrap();
    jobs.send(Job::SavePreview(
        2,
        SavePreview {
            original: true,
            width: 80,
            height: 60,
        },
    ))
    .unwrap();
    assert!(
        matches!(receive(), ImageUpdate::SavePreview(2, pixels) if pixels.as_slice()[0] == green)
    );
    jobs.send(Job::FrostedBackdrop).unwrap();
    let ImageUpdate::FrostedBackdrop(blurred) = receive() else {
        panic!("expected backdrop")
    };
    assert_eq!((blurred.width(), blurred.height()), (384, 192));
    assert!(
        blurred.as_slice()[350].b > 180,
        "the right half is outside the selected crop"
    );
    drop(jobs);
    worker.join().unwrap().unwrap();
}
