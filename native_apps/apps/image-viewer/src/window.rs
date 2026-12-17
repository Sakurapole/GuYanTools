use crate::{chrome::Chrome, files::Load, viewer::View};
use guyantools_native_ui_kit_wgpu::{GpuTexture, TexturePainter, ThemeMode, ThemePalette, UiFont};
use std::sync::Arc;
use winit::{
    dpi::PhysicalSize,
    window::{Theme, Window},
};

pub const TITLE: &str = "图片查看器 · GuYanTools";
pub struct Viewer {
    pub window: Arc<Window>,
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    painter: TexturePainter,
    font: UiFont,
    pub chrome: Chrome,
    pub image: Option<(View, GpuTexture)>,
    mode: ThemeMode,
    pub busy: bool,
    error: Option<&'static str>,
}
impl Viewer {
    pub async fn new(window: Arc<Window>) -> Result<Self, Box<dyn std::error::Error>> {
        let instance = wgpu::Instance::default();
        let surface = instance.create_surface(window.clone())?;
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                compatible_surface: Some(&surface),
                ..Default::default()
            })
            .await?;
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                required_limits: wgpu::Limits::default().using_resolution(adapter.limits()),
                ..Default::default()
            })
            .await?;
        let size = window.inner_size();
        let config = surface
            .get_default_config(&adapter, size.width.max(1), size.height.max(1))
            .ok_or("unsupported surface")?;
        surface.configure(&device, &config);
        let painter = TexturePainter::new(&device, &queue, config.format);
        let font = UiFont::system()?;
        let chrome = Chrome::new(
            config.width,
            config.height,
            window.scale_factor() as f32,
            false,
            false,
        );
        let mode = if window.theme() == Some(Theme::Dark) {
            ThemeMode::Dark
        } else {
            ThemeMode::Light
        };
        Ok(Self {
            window,
            surface,
            device,
            queue,
            config,
            painter,
            font,
            chrome,
            image: None,
            mode,
            busy: false,
            error: None,
        })
    }
    pub fn set_theme(&mut self, dark: bool) {
        self.mode = if dark {
            ThemeMode::Dark
        } else {
            ThemeMode::Light
        };
        self.window
            .set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));
        self.refresh();
    }
    pub fn refresh(&mut self) {
        self.chrome.invalidate();
        self.window.request_redraw();
    }
    pub fn action(&mut self, id: &str) {
        if id == "theme" {
            self.set_theme(self.mode == ThemeMode::Light);
            return;
        }
        if let Some((v, _)) = &mut self.image {
            match id {
                "fit" => v.reset(true),
                "actual" => v.reset(false),
                "in" => v.zoom(v.center(), 1.),
                "out" => v.zoom(v.center(), -1.),
                _ => return,
            }
            self.refresh();
        }
    }
    pub fn limit(&self) -> u32 {
        self.device.limits().max_texture_dimension_2d
    }
    pub fn resize(&mut self, size: PhysicalSize<u32>) {
        if size.width == 0 || size.height == 0 {
            return;
        }
        self.config.width = size.width.min(self.limit());
        self.config.height = size.height.min(self.limit());
        self.surface.configure(&self.device, &self.config);
        self.layout();
    }
    pub fn layout(&mut self) {
        self.chrome = Chrome::new(
            self.config.width,
            self.config.height,
            self.window.scale_factor() as f32,
            self.image.is_some(),
            self.busy,
        );
        if let Some((view, _)) = &mut self.image {
            view.resize(self.chrome.area);
        }
        self.window.request_redraw();
    }
    pub fn loaded(&mut self, result: Load) {
        self.busy = false;
        self.error = result
            .and_then(|selected| {
                if let Some((name, image)) = selected {
                    let texture = self
                        .painter
                        .upload(image.width(), image.height(), image.as_raw())
                        .map_err(|_| "无法创建图片纹理，请尝试较小的图片")?;
                    self.image = Some((View::new(image.dimensions(), self.chrome.area), texture));
                    self.window.set_title(&format!("{name} — {TITLE}"));
                }
                Ok(())
            })
            .err();
        self.layout();
    }
    pub fn draw(&mut self) -> Result<(), &'static str> {
        let frame = match self.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(frame)
            | wgpu::CurrentSurfaceTexture::Suboptimal(frame) => frame,
            wgpu::CurrentSurfaceTexture::Lost | wgpu::CurrentSurfaceTexture::Outdated => {
                self.resize(self.window.inner_size());
                return Ok(());
            }
            wgpu::CurrentSurfaceTexture::Occluded => return Ok(()),
            wgpu::CurrentSurfaceTexture::Timeout => {
                self.window.request_redraw();
                return Ok(());
            }
            wgpu::CurrentSurfaceTexture::Validation => return Err("surface validation failed"),
        };
        let theme = ThemePalette::from_mode(self.mode);
        self.chrome.prepare(
            &self.painter,
            &self.font,
            theme,
            self.image.as_ref().map(|(v, _)| v),
            self.error,
        )?;
        let layers: Vec<_> = self
            .image
            .iter()
            .map(|(v, texture)| (texture, v.bounds()))
            .chain(self.chrome.layers())
            .collect();
        self.painter.draw(&frame.texture, theme.background, &layers);
        self.window.pre_present_notify();
        self.queue.present(frame);
        Ok(())
    }
}
