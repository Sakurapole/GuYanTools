use crate::viewer::View;
use guyantools_native_ui_kit_wgpu::{
    ButtonBar, Canvas, GpuTexture, Rect, TexturePainter, ThemePalette, UiFont,
};

const TOP: f32 = 56.;
const BOTTOM: f32 = 36.;
pub struct Chrome {
    pub buttons: ButtonBar,
    pub area: Rect,
    pub scale: f32,
    height: u32,
    layers: Vec<(GpuTexture, Rect)>,
}
impl Chrome {
    pub fn new(width: u32, height: u32, scale: f32, loaded: bool, busy: bool) -> Self {
        let w = width as f32 / scale;
        let top = (TOP * scale).round();
        let bottom = (BOTTOM * scale).round();
        let area = Rect::new(
            0.,
            top,
            width as f32,
            (height as f32 - top - bottom).max(1.),
        );
        let mut buttons = ButtonBar::default();
        buttons.add(
            "open",
            if busy {
                "正在打开…"
            } else {
                "打开图片"
            },
            Rect::new(16., 11., 100., 34.),
            true,
            !busy,
        );
        buttons.add(
            "theme",
            "明暗",
            Rect::new(if loaded { 125. } else { w - 74. }, 11., 58., 34.),
            false,
            true,
        );
        if loaded {
            for (id, label, x, width) in [
                ("out", "−", 332., 36.),
                ("in", "+", 218., 36.),
                ("actual", "1 : 1", 168., 58.),
                ("fit", "适应窗口", 102., 86.),
            ] {
                buttons.add(id, label, Rect::new(w - x, 11., width, 34.), false, true);
            }
        }
        Self {
            buttons,
            area,
            height,
            scale,
            layers: vec![],
        }
    }
    pub fn invalidate(&mut self) {
        self.layers.clear();
    }
    pub fn layers(&self) -> impl Iterator<Item = (&GpuTexture, Rect)> {
        self.layers.iter().map(|(texture, rect)| (texture, *rect))
    }
    pub fn prepare(
        &mut self,
        painter: &TexturePainter,
        font: &UiFont,
        theme: ThemePalette,
        view: Option<&View>,
        error: Option<&str>,
    ) -> Result<(), &'static str> {
        if !self.layers.is_empty() {
            return Ok(());
        }
        let s = self.scale;
        let w = self.area.width / s;
        let mut layer = |rect: Rect, background, paint: &dyn Fn(&mut Canvas)| {
            let (width, height) = (rect.width as u32, rect.height as u32);
            let mut canvas =
                Canvas::new(font, width, height, s, background).ok_or("invalid canvas size")?;
            paint(&mut canvas);
            self.layers
                .push((painter.upload(width, height, canvas.rgba())?, rect));
            Ok::<_, &'static str>(())
        };
        layer(
            Rect::new(0., 0., self.area.width, self.area.y),
            theme.surface,
            &|c| {
                self.buttons.paint(c, theme);
                if let Some(v) = view {
                    c.label(
                        &format!("{:.0}%", v.scale * 100.),
                        Rect::new(w - 296., 0., 78., TOP),
                        14.,
                        theme.text,
                    );
                } else {
                    c.label("Ctrl + O", Rect::new(122., 0., 76., TOP), 13., theme.text);
                }
                c.rounded_rect(Rect::new(0., TOP - 1., w, 1.), 0., theme.border);
            },
        )?;
        let bottom = (BOTTOM * s).round();
        layer(
            Rect::new(0., self.height as f32 - bottom, self.area.width, bottom),
            theme.surface,
            &|c| {
                c.rounded_rect(Rect::new(0., 0., w, 1.), 0., theme.border);
                let status = if let Some(v) = view {
                    format!(
                        "{} × {} px     ·     滚轮缩放     拖动平移     0 适应窗口     1 原始尺寸",
                        v.size.0, v.size.1
                    )
                } else {
                    "PNG   /   JPEG   /   WebP   /   GIF   /   BMP   /   TIFF   /   ICO".into()
                };
                c.label(
                    error.unwrap_or(&status),
                    Rect::new(8., 0., w - 16., BOTTOM),
                    13.,
                    if error.is_some() {
                        theme.danger
                    } else {
                        theme.text
                    },
                );
            },
        )?;
        if view.is_none() {
            let width = (420. * s).round();
            let height = (184. * s).round();
            let rect = Rect::new(
                ((self.area.width - width) * 0.5).round(),
                (self.area.y + (self.area.height - height) * 0.5).round(),
                width,
                height,
            );
            layer(rect, theme.background, &|c| {
                c.rounded_rect(Rect::new(160., 8., 100., 76.), 12., theme.primary);
                c.rounded_rect(Rect::new(165., 13., 90., 66.), 8., theme.surface);
                c.rounded_rect(Rect::new(179., 24., 14., 14.), 7., theme.primary_action);
                c.polygon(
                    &[(171., 72.), (193., 49.), (216., 72.)],
                    theme.primary_action,
                );
                c.polygon(&[(194., 72.), (224., 35.), (249., 72.)], theme.primary);
                c.label(
                    if error.is_some() {
                        "这张图片没能打开"
                    } else {
                        "选择一张图片开始查看"
                    },
                    Rect::new(0., 96., 420., 40.),
                    21.,
                    theme.text,
                );
                c.label(
                    "点击左上角「打开图片」，或按 Ctrl + O",
                    Rect::new(0., 140., 420., 28.),
                    14.,
                    theme.text,
                );
            })?;
        }
        Ok(())
    }
}
