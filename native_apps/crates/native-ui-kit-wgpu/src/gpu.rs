use crate::{canvas::Canvas, ComponentView, ThemePalette};
use std::sync::Arc;
use wgpu::{util::TextureBlitter, *};
use winit::window::Window;

// The same premultiplied vector layer is composited into a swapchain or an offscreen target.
pub(crate) struct Compositor {
    pub device: Device,
    pub queue: Queue,
    blitter: TextureBlitter,
    source: TextureFormat,
}
impl Compositor {
    pub async fn new(adapter: &Adapter, format: TextureFormat) -> Result<Self, String> {
        let (device, queue) = adapter
            .request_device(&DeviceDescriptor::default())
            .await
            .map_err(|e| e.to_string())?;
        let blitter = TextureBlitter::new(&device, format);
        let source = if format.is_srgb() {
            TextureFormat::Rgba8UnormSrgb
        } else {
            TextureFormat::Rgba8Unorm
        };
        Ok(Self {
            device,
            queue,
            blitter,
            source,
        })
    }
    pub fn encode(
        &self,
        encoder: &mut CommandEncoder,
        view: &TextureView,
        pixels: &tiny_skia::Pixmap,
    ) {
        let size = Extent3d {
            width: pixels.width(),
            height: pixels.height(),
            depth_or_array_layers: 1,
        };
        let texture = self.device.create_texture(&TextureDescriptor {
            label: Some("GuYanTools UI layer"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: TextureDimension::D2,
            format: self.source,
            usage: TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST,
            view_formats: &[],
        });
        self.queue.write_texture(
            texture.as_image_copy(),
            pixels.data(),
            TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(size.width * 4),
                rows_per_image: None,
            },
            size,
        );
        self.blitter.copy(
            &self.device,
            encoder,
            &texture.create_view(&Default::default()),
            view,
        );
    }
}

pub struct WindowRenderer {
    window: Arc<Window>,
    surface: Surface<'static>,
    config: SurfaceConfiguration,
    compositor: Compositor,
}
impl WindowRenderer {
    pub fn new(window: Arc<Window>) -> Result<Self, String> {
        let instance = Instance::default();
        let surface = instance
            .create_surface(window.clone())
            .map_err(|e| e.to_string())?;
        let adapter = pollster::block_on(instance.request_adapter(&RequestAdapterOptions {
            compatible_surface: Some(&surface),
            ..Default::default()
        }))
        .map_err(|e| e.to_string())?;
        let size = window.inner_size();
        let config = surface
            .get_default_config(&adapter, size.width.max(1), size.height.max(1))
            .ok_or("No compatible surface format")?;
        let compositor = pollster::block_on(Compositor::new(&adapter, config.format))?;
        surface.configure(&compositor.device, &config);
        Ok(Self {
            window,
            surface,
            config,
            compositor,
        })
    }
    pub fn draw(&mut self, widget: &mut ComponentView, theme: ThemePalette) {
        let size = self.window.inner_size();
        if size.width == 0 || size.height == 0 {
            return;
        }
        let mut canvas = Canvas::new(
            size.width,
            size.height,
            self.window.scale_factor() as f32,
            theme,
        );
        widget.paint(&mut canvas, None);
        self.present(&canvas.pixels);
    }
    /// Present the kit's public Canvas using the same swapchain as ComponentView.
    pub fn draw_canvas(&mut self, canvas: &crate::Canvas<'_>) {
        self.present(canvas.pixmap());
    }
    fn present(&mut self, pixels: &tiny_skia::Pixmap) {
        let size = self.window.inner_size();
        if size.width == 0 || size.height == 0 {
            return;
        }
        if (pixels.width(), pixels.height()) != (size.width, size.height) {
            self.window.request_redraw();
            return;
        }
        let gpu = &self.compositor;
        if (size.width, size.height) != (self.config.width, self.config.height) {
            self.config.width = size.width;
            self.config.height = size.height;
            self.surface.configure(&gpu.device, &self.config);
        }
        let frame = match self.surface.get_current_texture() {
            CurrentSurfaceTexture::Success(f) | CurrentSurfaceTexture::Suboptimal(f) => f,
            CurrentSurfaceTexture::Lost | CurrentSurfaceTexture::Outdated => {
                self.surface.configure(&gpu.device, &self.config);
                self.window.request_redraw();
                return;
            }
            CurrentSurfaceTexture::Timeout => {
                self.window.request_redraw();
                return;
            }
            _ => return,
        };
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        gpu.encode(
            &mut encoder,
            &frame.texture.create_view(&Default::default()),
            pixels,
        );
        gpu.queue.submit([encoder.finish()]);
        self.window.pre_present_notify();
        gpu.queue.present(frame);
    }
}
