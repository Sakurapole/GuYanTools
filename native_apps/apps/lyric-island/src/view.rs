use crate::{
    placement::{selected, Screen},
    platform::Devices,
    settings::Settings,
    tasks::Event,
    DeviceRow, IslandWindow, Look, Options, SettingsWindow, UiTheme,
};
use guyantools_native_ui_kit_slint::{apply_ui_theme, ThemeMode};
use slint::{
    winit_030::{winit::window::Theme, WinitWindowAccessor},
    Color, ComponentHandle, Image, ModelRc, SharedPixelBuffer, VecModel,
};
use std::{cell::RefCell, rc::Rc, sync::mpsc};

fn rgb(value: u32) -> Color {
    Color::from_rgb_u8((value >> 16) as u8, (value >> 8) as u8, value as u8)
}

impl From<&Settings> for Look {
    fn from(p: &Settings) -> Self {
        Self {
            docked: p.docked,
            font_name: if p.font.is_empty() {
                "Microsoft YaHei UI"
            } else {
                &p.font
            }
            .into(),
            bold: p.bold,
            glow: p.glow,
            foreground: rgb(p.foreground),
            highlight: rgb(p.highlight),
            background: rgb(p.background),
            opacity: p.opacity as f32 / 100.,
            tint: p.background_opacity as f32 / 100.,
            scale: p.scale as f32 / 100.,
            corner_radius: p.corner_radius as f32 / 100.,
            left: p.left,
            right: p.right,
        }
    }
}

impl From<&Settings> for Options {
    fn from(p: &Settings) -> Self {
        Self {
            enabled: p.enabled,
            auto_hide: p.auto_hide,
            fullscreen: p.hide_fullscreen,
            fullscreen_lyrics: p.hide_fullscreen_lyrics,
            online: p.online,
            two_lines: p.two_lines,
            hide_translation: p.hide_translation,
            info_only: p.info_only,
            karaoke: p.karaoke,
            shortcut: p.shortcut,
            font: p.font.as_str().into(),
            preset: p.preset(),
            default_delay: p.default_delay as i32,
            animation_mode: p.animation_mode,
        }
    }
}

pub struct View {
    pub panel: SettingsWindow,
    pub island: IslandWindow,
    device_ids: Rc<RefCell<Vec<String>>>,
}

impl View {
    pub fn new(sender: mpsc::Sender<Event>, preview: bool) -> Result<Self, slint::PlatformError> {
        let panel = SettingsWindow::new()?;
        let island = IslandWindow::new()?;
        panel.set_preview(preview);
        let tx = sender.clone();
        panel.on_action(move |key| {
            let _ = tx.send(Event::Action(key.to_string()));
        });
        let tx = sender.clone();
        panel.on_adjust(move |key, v| {
            let _ = tx.send(Event::Adjust(key.to_string(), v));
        });
        let tx = sender.clone();
        let device_ids = Rc::new(RefCell::new(Vec::<String>::new()));
        let ids = device_ids.clone();
        panel.on_device(move |i, v| {
            if let Some(id) = ids.borrow().get(i as usize) {
                let _ = tx.send(Event::Device(id.clone(), v));
            }
        });
        let tx = sender.clone();
        island.on_start_drag(move || {
            let _ = tx.send(Event::Action("drag".into()));
        });
        let tx = sender.clone();
        island.on_context_menu(move || {
            let _ = tx.send(Event::Action("menu".into()));
        });
        let tx = sender.clone();
        island.window().on_close_requested(move || {
            let _ = tx.send(Event::Action("off".into()));
            slint::CloseRequestResponse::KeepWindowShown
        });
        panel.window().on_close_requested(move || {
            let _ = sender.send(Event::Action("dismiss".into()));
            slint::CloseRequestResponse::KeepWindowShown
        });
        let view = Self {
            panel,
            island,
            device_ids,
        };
        let system_dark = view
            .panel
            .window()
            .with_winit_window(|w| w.theme() == Some(Theme::Dark))
            .unwrap_or(false);
        view.theme(system_dark);
        Ok(view)
    }

    pub fn theme(&self, dark: bool) {
        let ui = self.panel.global::<UiTheme>();
        apply_ui_theme!(
            self.panel.global::<UiTheme>(),
            if dark {
                ThemeMode::Dark
            } else {
                ThemeMode::Light
            }
        );
        let colors: &[(&str, u32)] = if dark {
            include!(concat!(env!("OUT_DIR"), "/dark.rs"))
        } else {
            include!(concat!(env!("OUT_DIR"), "/light.rs"))
        };
        for &(name, value) in colors {
            let color = rgb(value);
            match name {
                "--theme-surface-page" => ui.set_background(color),
                "--theme-surface" => ui.set_surface(color),
                "--theme-surface-muted" => ui.set_surface_muted(color),
                "--theme-ink" => {
                    ui.set_text(color);
                    ui.set_border(color.with_alpha(0.12));
                }
                "--theme-ink-muted" => ui.set_text_muted(color),
                "--theme-primary-bg" => ui.set_primary(color),
                "--theme-action-bg" => ui.set_primary_action(color),
                "--theme-action-hover" => ui.set_primary_action_hover(color),
                "--theme-action-text" => ui.set_primary_action_text(color),
                "--gt-color-danger" => ui.set_danger(color),
                _ => (),
            }
        }
        self.title_theme(dark);
    }

    fn title_theme(&self, dark: bool) {
        self.panel.window().with_winit_window(|w| {
            w.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }))
        });
    }

    pub fn show(&self) -> Result<(), slint::PlatformError> {
        let opening = !self.panel.window().is_visible();
        self.panel.show()?;
        if opening {
            self.title_theme(self.panel.global::<UiTheme>().get_dark());
            self.panel.invoke_reveal_page();
        }
        self.panel.window().set_minimized(false);
        self.panel.window().with_winit_window(|w| w.focus_window());
        Ok(())
    }

    pub fn config(&self, p: &Settings) {
        self.panel.set_prefs(p.into());
        self.panel.set_look(p.into());
        self.island.set_look(p.into());
    }

    pub fn motion_policy(&self, reduced: bool) {
        self.panel.global::<UiTheme>().set_reduced_motion(reduced);
        self.island.set_reduced_motion(reduced);
    }

    pub fn monitors(&self, p: &Settings, screens: &[Screen]) {
        self.panel.set_screens(ModelRc::new(VecModel::from(
            screens
                .iter()
                .enumerate()
                .map(|(i, s)| s.label(i).into())
                .collect::<Vec<_>>(),
        )));
        self.panel
            .set_screen_index(selected(screens, &p.monitor) as i32);
    }

    pub fn devices(&self, p: &Settings, d: &Devices) {
        *self.device_ids.borrow_mut() = d.outputs.iter().map(|o| o.id.clone()).collect();
        self.panel.set_devices(ModelRc::new(VecModel::from(
            d.outputs
                .iter()
                .map(|o| DeviceRow {
                    name: o.name.as_str().into(),
                    active: d.current == o.id,
                    custom: p.delays.contains_key(&o.id),
                    delay: p.delay(&o.id) as i32,
                })
                .collect::<Vec<_>>(),
        )));
        let prefix = if d.outputs.is_empty() {
            "未检测到设备，使用默认延迟"
        } else {
            "播放设备"
        };
        self.panel.set_device_status(
            format!("{}  ·  当前延迟 {} 毫秒", prefix, p.delay(&d.current)).into(),
        );
    }

    pub fn cover(&self, img: Option<image::RgbaImage>) {
        let cover = img
            .map(|data| {
                Image::from_rgba8(SharedPixelBuffer::clone_from_slice(
                    data.as_raw(),
                    data.width(),
                    data.height(),
                ))
            })
            .unwrap_or_default();
        self.panel.set_cover(cover.clone());
        self.island.set_cover(cover);
    }
}
