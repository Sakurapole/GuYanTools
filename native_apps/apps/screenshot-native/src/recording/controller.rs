//! The Slint controller owns one toolbar and one worker. Only the worker
//! touches media objects. Callbacks borrow the controller weakly.
use guyantools_native_screenshot_contract::{RecordingEvent, RecordingOpen, CHANNEL_RECORD_EVENT};
use guyantools_native_ui_kit_slint::apply_ui_theme;
use serde_json::Value;
use slint::{
    winit_030::WinitWindowAccessor, ComponentHandle, ModelRc, SharedString, Timer, TimerMode,
    VecModel,
};
use std::{
    cell::{Cell, RefCell},
    path::PathBuf,
    rc::Rc,
    sync::{
        mpsc::{self, Sender},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

use super::{
    audio::{self, Microphone},
    encoder::Candidate,
    frame::{self, Outline},
    mf,
    model::{Area, Encoder, Options},
    screen::{Screen, WindowTarget},
    source::Target,
    worker::{self, Completed, Progress},
};
use crate::{
    runtime::{Command, Commands},
    RecordingToolbar, ScreenshotOverlay, Session, UiPalette, UiTheme,
};

#[cfg(test)]
#[path = "handoff_test.rs"]
mod handoff_test;

struct Running {
    command: Sender<worker::Command>,
    result: JoinHandle<Result<Completed, String>>,
    latest: Arc<Mutex<Option<Progress>>>,
}

impl Running {
    fn begin(path: PathBuf, target: Target, options: Options) -> Result<Self, String> {
        let (command, input) = mpsc::channel();
        let latest = Arc::new(Mutex::new(None));
        let output = latest.clone();
        let result = thread::Builder::new()
            .name("native-screen-recorder".into())
            .spawn(move || {
                worker::run(&path, target, options, input, |progress| {
                    if let Ok(mut pending) = output.lock() {
                        *pending = Some(progress.clone());
                    }
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(Self {
            command,
            result,
            latest,
        })
    }
    fn send(&self, cmd: worker::Command) {
        let _ = self.command.send(cmd);
    }
}

pub struct Controller {
    bar: RecordingToolbar,
    outline: Outline,
    grant: RecordingOpen,
    screen: Screen,
    area: Area,
    work: Area,
    commands: Commands,
    timer: Timer,
    discovering: Cell<bool>,
    running: RefCell<Option<Running>>,
    sources: RefCell<Vec<WindowTarget>>,
    devices: RefCell<Vec<Microphone>>,
    encoders: RefCell<Vec<String>>,
    pending: RefCell<Option<RecordingEvent>>,
    exiting: Cell<bool>,
}

fn strings(items: impl IntoIterator<Item = String>) -> ModelRc<SharedString> {
    ModelRc::new(VecModel::from(
        items
            .into_iter()
            .map(SharedString::from)
            .collect::<Vec<_>>(),
    ))
}

fn validate(grant: &RecordingOpen, s: &Session) -> Result<Area, String> {
    let bg = &s.background;
    let rect = grant.region;
    let display = grant.display.physical_bounds;
    let crop = s.crop.ok_or("SCREENSHOT_ASSET_INVALID")?;
    if s.id != grant.session_id
        || !s.outputting
        || s.last_output.as_deref() != Some("record")
        || s.asset.as_deref() != Some(grant.asset_id.as_str())
        || s.cropped.is_none()
        || grant.recording_id.is_empty()
        || grant.display.id != bg.display_id
        || display.x != bg.origin_x as f64
        || display.y != bg.origin_y as f64
        || display.width != bg.width as f64
        || display.height != bg.height as f64
        || rect.x != crop.x as f64
        || rect.y != crop.y as f64
        || rect.width != crop.width as f64
        || rect.height != crop.height as f64
        || !grant.display.work_area.is_valid()
        || !grant.display.scale_factor.is_finite()
        || grant.display.scale_factor <= 0.0
    {
        return Err("SCREENSHOT_ASSET_INVALID".into());
    }
    let path = std::path::Path::new(&grant.output_path);
    if !path.is_absolute()
        || path.file_name().and_then(|s| s.to_str()) != Some("clip.mp4")
        || path
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|s| s.to_str())
            != Some(&grant.recording_id)
        || path.try_exists().unwrap_or(true)
    {
        return Err("SCREEN_RECORDING_PATH_INVALID".into());
    }
    Ok(Area {
        x: bg
            .origin_x
            .checked_add_unsigned(crop.x)
            .ok_or("invalid x")?,
        y: bg
            .origin_y
            .checked_add_unsigned(crop.y)
            .ok_or("invalid y")?,
        width: crop.width,
        height: crop.height,
    })
}

impl Controller {
    pub fn id(&self) -> &str {
        &self.grant.recording_id
    }
    pub fn open(
        grant: RecordingOpen,
        s: &Session,
        overlay: &ScreenshotOverlay,
    ) -> Result<Rc<Self>, String> {
        let requested = validate(&grant, s)?;
        let bounds = grant.display.physical_bounds;
        let expected = Area {
            x: bounds.x as i32,
            y: bounds.y as i32,
            width: bounds.width as u32,
            height: bounds.height as u32,
        };
        let screen = Screen::at(
            expected.x + (expected.width / 2) as i32,
            expected.y + (expected.height / 2) as i32,
        )?;
        let area = requested.on_screen(expected, screen.area)?;
        if (screen.dpi as f64 - grant.display.scale_factor * 96.).abs() > 1. {
            return Err("显示器已更改，请重新框选".into());
        }
        let work = grant.display.work_area;
        let work = Area {
            x: work.x as i32,
            y: work.y as i32,
            width: work.width as u32,
            height: work.height as u32,
        };
        let rect = frame::toolbar(area, work, grant.display.scale_factor, 0., false, None);
        let bar = RecordingToolbar::new().map_err(|e| e.to_string())?;
        apply_ui_theme!(bar.global::<UiTheme>(), animated UiPalette);
        let outline = Outline::create(area, screen.area)?;
        let state = Rc::new(Self {
            bar,
            outline,
            grant,
            screen,
            area,
            work,
            commands: s.commands.clone(),
            timer: Timer::default(),
            discovering: Cell::new(false),
            running: RefCell::new(None),
            sources: RefCell::new(Vec::new()),
            devices: RefCell::new(Vec::new()),
            encoders: RefCell::new(Vec::new()),
            pending: RefCell::new(None),
            exiting: Cell::new(false),
        });
        let bar = &state.bar;
        let theme = overlay.global::<UiTheme>();
        state.appearance(
            theme.get_dark(),
            theme.get_liquid_glass(),
            theme.get_reduced_motion(),
        );
        bar.set_dimensions(format!("{} × {}", area.width, area.height).into());
        bar.set_has_recovery(state.grant.has_recovery);
        state.describe_target(0);
        bar.set_targets(strings(["当前选区".into()]));
        bar.set_devices(strings(["系统默认输入".into()]));
        bar.set_encoders(strings([
            "自动选择".into(),
            "仅硬件编码".into(),
            "CPU 软件编码".into(),
        ]));
        state.wire();
        bar.window()
            .set_position(slint::PhysicalPosition::new(rect.x, rect.y));
        bar.window()
            .set_size(slint::PhysicalSize::new(rect.width, rect.height));
        bar.show().map_err(|e| e.to_string())?;
        Ok(state)
    }

    pub fn matches(&self, session: &Session) -> bool {
        validate(&self.grant, session).is_ok()
    }

    pub async fn ready(self: &Rc<Self>) -> Result<(), String> {
        let _window = self
            .bar
            .window()
            .winit_window()
            .await
            .map_err(|e| e.to_string())?;
        let rect = frame::toolbar(
            self.area,
            self.work,
            self.grant.display.scale_factor,
            0.,
            false,
            None,
        );
        self.outline.visible(true);
        frame::place(self.bar.window(), rect)
    }

    fn load_devices(self: &Rc<Self>) {
        if self.discovering.replace(true) {
            return;
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        let _ = thread::Builder::new()
            .name("recording-devices".into())
            .spawn(move || {
                let Ok(_platform) = mf::Platform::start() else {
                    return;
                };
                let microphones = audio::microphones().unwrap_or_default();
                let mut names = Vec::new();
                for c in Candidate::choices(&Encoder::Hardware, None) {
                    if !names.contains(&c.name) {
                        names.push(c.name);
                    }
                }
                let _ = tx.send((microphones, names));
            });
        let weak = Rc::downgrade(self);
        let _ = slint::spawn_local(async move {
            let result = rx.await;
            let Some(s) = weak.upgrade() else {
                return;
            };
            s.discovering.set(false);
            if s.bar.get_phase() != "idle" {
                return;
            }
            if let Ok((devices, encoders)) = result {
                let mic_index = s.bar.get_device_index();
                let encoder_index = s.bar.get_encoder_index();
                let selected_device = (mic_index > 0)
                    .then(|| {
                        s.devices
                            .borrow()
                            .get((mic_index - 1) as usize)
                            .map(|m| m.id.clone())
                    })
                    .flatten();
                let selected_encoder = (encoder_index > 2)
                    .then(|| {
                        s.encoders
                            .borrow()
                            .get((encoder_index - 3) as usize)
                            .cloned()
                    })
                    .flatten();
                let mic_index = selected_device
                    .and_then(|id| devices.iter().position(|m| m.id == id))
                    .map_or(0, |i| i as i32 + 1);
                let encoder_index = if let Some(name) = selected_encoder {
                    encoders
                        .iter()
                        .position(|e| *e == name)
                        .map_or(1, |i| i as i32 + 3)
                } else {
                    encoder_index
                };
                s.bar.set_devices(strings(
                    std::iter::once("系统默认输入".to_owned())
                        .chain(devices.iter().map(|m| m.name.clone())),
                ));
                s.bar.set_encoders(strings(
                    [
                        "自动选择".into(),
                        "仅硬件编码".into(),
                        "CPU 软件编码".into(),
                    ]
                    .into_iter()
                    .chain(encoders.iter().cloned()),
                ));
                s.devices.replace(devices);
                s.encoders.replace(encoders);
                s.bar.set_device_index(mic_index);
                s.bar.set_encoder_index(encoder_index);
            }
        });
    }

    pub fn appearance(&self, dark: bool, glass: bool, reduced: bool) {
        let theme = self.bar.global::<UiTheme>();
        theme.set_dark(dark);
        theme.set_liquid_glass(glass);
        theme.set_reduced_motion(reduced);
    }

    fn describe_target(&self, index: i32) {
        let summary = if index > 0 {
            let source = self.sources.borrow();
            let title = source
                .get((index - 1) as usize)
                .map(|t| t.title.as_str())
                .unwrap_or("");
            format!("窗口 · {title}")
        } else {
            let w = self.area.width.max(16).next_multiple_of(2);
            let h = self.area.height.max(16).next_multiple_of(2);
            if (w, h) == (self.area.width, self.area.height) {
                "MP4   ·   H.264   ·   选区原始像素".into()
            } else {
                format!("MP4   ·   H.264   ·   边缘补齐至 {w} × {h}")
            }
        };
        self.bar.set_selection(summary.into());
    }

    fn wire(self: &Rc<Self>) {
        let weak = Rc::downgrade(self);
        self.bar.on_command(move |command| {
            if let Some(s) = weak.upgrade() {
                if let Err(error) = s.command(&command) {
                    s.idle_error(error);
                }
            }
        });
        let weak = Rc::downgrade(self);
        self.bar.on_target_selected(move |index| {
            if let Some(s) = weak.upgrade() {
                s.outline.visible(index <= 0);
                s.describe_target(index);
            }
        });
        let weak = Rc::downgrade(self);
        self.bar.on_change_volume(move || {
            if let Some(s) = weak.upgrade() {
                s.send(worker::Command::Gain(s.gain()));
            }
        });
        let weak = self.bar.as_weak();
        self.bar.on_drag_window(move || {
            if let Some(bar) = weak.upgrade() {
                let _ = bar.window().with_winit_window(|w| w.drag_window());
            }
        });
        let weak = self.bar.as_weak();
        self.bar.window().on_close_requested(move || {
            if let Some(bar) = weak.upgrade() {
                bar.invoke_command("close".into());
            }
            slint::CloseRequestResponse::KeepWindowShown
        });
        let weak = self.bar.as_weak();
        self.bar.window().on_winit_window_event(move |_, event| {
            use slint::winit_030::{
                winit::{
                    event::{ElementState, WindowEvent},
                    keyboard::{Key, NamedKey},
                },
                EventResult,
            };
            if let WindowEvent::KeyboardInput { event, .. } = event {
                if event.logical_key == Key::Named(NamedKey::Escape)
                    && event.state == ElementState::Pressed
                {
                    if let Some(bar) = weak.upgrade() {
                        if bar.get_expanded() {
                            bar.invoke_command("settings".into());
                        } else if bar.get_phase() == "idle" {
                            bar.invoke_command("close".into());
                        }
                    }
                    return EventResult::PreventDefault;
                }
            }
            EventResult::Propagate
        });
    }

    fn layout(&self) {
        let p = self.bar.window().position();
        let panel = if !self.bar.get_expanded() {
            0.
        } else if self.bar.get_phase() != "idle" {
            156.
        } else if self.bar.get_quality() == "自定义" {
            408.
        } else {
            368.
        };
        let rect = frame::toolbar(
            self.area,
            self.work,
            self.grant.display.scale_factor,
            panel,
            !self.bar.get_message().is_empty(),
            Some((p.x, p.y)),
        );
        self.bar
            .window()
            .set_size(slint::PhysicalSize::new(rect.width, rect.height));
        let _ = frame::place(self.bar.window(), rect);
    }

    fn gain(&self) -> [f32; 2] {
        [
            self.bar.get_system_volume() / 100.,
            self.bar.get_mic_volume() / 100.,
        ]
    }

    fn options(&self) -> Result<(Target, Options), String> {
        let b = &self.bar;
        let target = match b.get_source_index() {
            0 | -1 => Target::Region {
                screen: self.screen,
                area: self.area,
            },
            i => Target::Window(
                self.sources
                    .borrow()
                    .get((i - 1) as usize)
                    .cloned()
                    .ok_or("请重新选择录制窗口")?,
            ),
        };
        let encoder = match b.get_encoder_index() {
            0 | -1 => Encoder::Auto,
            1 => Encoder::Hardware,
            2 => Encoder::Software,
            i => Encoder::Named(
                self.encoders
                    .borrow()
                    .get((i - 3) as usize)
                    .cloned()
                    .ok_or("请重新选择编码器")?,
            ),
        };
        let mic_id = if b.get_device_index() > 0 {
            Some(
                self.devices
                    .borrow()
                    .get((b.get_device_index() - 1) as usize)
                    .ok_or("请重新选择麦克风")?
                    .id
                    .clone(),
            )
        } else {
            None
        };
        let quality = match b.get_quality().as_str() {
            "标准" => 100,
            "超清" => 400,
            _ => 220,
        };
        Ok((
            target,
            Options {
                fps: b.get_rate().parse().map_err(|_| "请选择帧率")?,
                encoder,
                quality,
                bitrate_mbps: (b.get_quality() == "自定义")
                    .then(|| b.get_custom_rate().round() as u32),
                cursor: b.get_include_cursor(),
                system: b.get_system_audio(),
                mic: b.get_microphone(),
                volume: self.gain(),
                mic_id,
                audio_kbps: b.get_audio_rate().parse().map_err(|_| "请选择音频码率")?,
            },
        ))
    }

    fn command(self: &Rc<Self>, command: &str) -> Result<(), String> {
        let phase = self.bar.get_phase();
        match (command, phase.as_str()) {
            ("layout", _) => self.layout(),
            ("settings", "idle" | "recording" | "paused") => {
                // Device discovery is opt-in with settings. The collapsed
                // toolbar holds no WASAPI/MF clients and has no polling timer.
                if !self.bar.get_expanded() && phase == "idle" {
                    self.load_devices();
                }
                if !self.bar.get_expanded() && phase == "idle" && self.bar.get_source_index() <= 0 {
                    let targets = WindowTarget::list();
                    self.bar.set_targets(strings(
                        std::iter::once("当前选区".to_owned())
                            .chain(targets.iter().map(|w| w.title.clone())),
                    ));
                    self.sources.replace(targets);
                    self.bar.set_source_index(0);
                }
                self.bar.set_expanded(!self.bar.get_expanded());
                self.layout();
            }
            ("toggle", "idle") => {
                self.screen.check()?;
                let (target, options) = self.options()?;
                frame::protect(self.bar.window(), true)?;
                self.bar.set_expanded(false);
                self.bar.set_message("".into());
                self.bar.set_phase("starting".into());
                self.bar.set_clock("00:00:00".into());
                self.bar.set_status("初始化采集设备和编码器".into());
                self.layout();
                self.running.replace(Some(Running::begin(
                    self.grant.output_path.clone().into(),
                    target,
                    options,
                )?));
                let weak = Rc::downgrade(self);
                self.timer
                    .start(TimerMode::Repeated, Duration::from_millis(100), move || {
                        if let Some(s) = weak.upgrade() {
                            s.poll();
                        }
                    });
            }
            ("toggle", "recording") => self.send(worker::Command::Pause),
            ("toggle", "paused") => self.send(worker::Command::Resume),
            ("stop" | "close", "recording" | "paused" | "starting") => {
                self.exiting.set(phase == "starting");
                self.stop(None);
            }
            ("close", "idle") => self.finish_request(RecordingEvent::Discarded {
                recording_id: self.id().into(),
            }),
            ("close", "preview-error") => self.finish_request(RecordingEvent::Retained {
                recording_id: self.id().into(),
            }),
            ("recover", "idle") => self.finish_request(RecordingEvent::Recover {
                recording_id: self.id().into(),
            }),
            ("retry-preview", "preview-error") => {
                let request = self.pending.borrow().clone();
                if let Some(event) = request {
                    self.finish_request(event);
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn send(&self, cmd: worker::Command) {
        if let Some(worker) = self.running.borrow().as_ref() {
            worker.send(cmd);
        }
    }

    fn stop(&self, reason: Option<String>) {
        self.bar.set_expanded(false);
        self.bar.set_phase("stopping".into());
        self.bar.set_status("正在完成 MP4".into());
        self.layout();
        self.send(worker::Command::Stop(reason));
    }

    pub fn interrupt(&self, reason: String) {
        self.outline.visible(false);
        if self.running.borrow().is_some() {
            self.stop(Some(reason));
        } else if self.pending.borrow().is_none() {
            self.finish_request(RecordingEvent::Discarded {
                recording_id: self.id().into(),
            });
        }
    }

    fn idle_error(&self, message: String) {
        let _ = frame::protect(self.bar.window(), false);
        self.bar.set_phase("idle".into());
        self.bar.set_message(message.into());
        self.layout();
    }

    fn update(&self, p: Progress) {
        if self.bar.get_phase() == "stopping" {
            return;
        }
        let secs = p.elapsed.as_secs();
        let warning = if p.low_space {
            "磁盘可用空间低于 512 MiB，请尽快结束并保存录屏"
        } else {
            ""
        };
        if self.bar.get_message() != warning {
            self.bar.set_message(warning.into());
            self.layout();
        }
        self.bar.set_phase(if p.paused {
            "paused".into()
        } else {
            "recording".into()
        });
        self.bar
            .set_clock(format!("{:02}:{:02}:{:02}", secs / 3600, secs / 60 % 60, secs % 60).into());
        self.bar.set_status(
            format!("{} × {}  ·  {}", p.format.width, p.format.height, p.capture).into(),
        );
        self.bar
            .set_encoder(p.encoder.trim_end_matches(" Encoder MFT").into());
        self.bar.set_meter(
            format!(
                "{}  ·  {:.1} MB",
                if p.paused {
                    "已暂停".into()
                } else {
                    format!("{} FPS", p.fps)
                },
                p.bytes as f64 / 1e6
            )
            .into(),
        );
        self.bar.set_mic_level(p.levels[1]);
        self.bar.set_system_level(p.levels[0]);
        self.bar.set_selection(
            format!(
                "{}  ·  {} 帧  ·  跳过 {} 帧",
                if p.gpu {
                    "D3D11 纹理编码"
                } else {
                    "选区像素编码"
                },
                p.frames,
                p.dropped
            )
            .into(),
        );
    }

    fn poll(&self) {
        {
            let current = self.running.borrow();
            let Some(job) = current.as_ref() else {
                return;
            };
            if let Ok(mut latest) = job.latest.lock() {
                if let Some(progress) = latest.take() {
                    self.update(progress);
                }
            }
            if !job.result.is_finished() {
                return;
            }
        }
        let Some(job) = self.running.take() else {
            return;
        };
        self.timer.stop();
        let outcome = job
            .result
            .join()
            .unwrap_or_else(|_| Err("录制线程异常结束".into()));
        let _ = frame::protect(self.bar.window(), false);
        if self.exiting.get() {
            self.finish_request(RecordingEvent::Discarded {
                recording_id: self.id().into(),
            });
            return;
        }
        match outcome {
            Ok(Completed { stats, notice }) => {
                self.outline.visible(false);
                self.finish_request(RecordingEvent::Completed {
                    recording_id: self.id().into(),
                    width: stats.format.width,
                    height: stats.format.height,
                    duration_ms: stats.elapsed.as_millis() as u64,
                    notice,
                });
            }
            Err(message) => {
                if std::path::Path::new(&self.grant.output_path).exists() {
                    self.outline.visible(false);
                    self.finish_request(RecordingEvent::Completed {
                        recording_id: self.id().into(),
                        width: self.area.width,
                        height: self.area.height,
                        duration_ms: 0,
                        notice: Some(message),
                    });
                } else {
                    self.idle_error(message);
                }
            }
        }
    }

    fn finish_request(&self, event: RecordingEvent) {
        self.bar.set_expanded(false);
        self.bar.set_phase("stopping".into());
        self.bar.set_status("正在处理录屏".into());
        self.layout();
        self.pending.replace(Some(event.clone()));
        let _ = self.commands.send(Command {
            session_id: self.grant.session_id.clone(),
            channel: CHANNEL_RECORD_EVENT,
            payload: serde_json::to_value(event).expect("serializable recording event"),
        });
    }

    pub fn reply(&self, id: &str, result: Result<Value, String>) -> bool {
        if id != self.grant.session_id {
            return false;
        }
        if result.is_ok_and(|v| v["accepted"] == true) {
            return true;
        }
        let request = self.pending.take();
        match request {
            Some(RecordingEvent::Recover { .. }) => self.idle_error("没有可恢复的完整片段".into()),
            Some(event @ RecordingEvent::Completed { .. }) => {
                self.pending.replace(Some(event));
                self.bar.set_phase("preview-error".into());
                self.bar
                    .set_message("暂时无法打开回放，可重试。关闭后保留可恢复的片段。".into());
                self.layout();
            }
            _ => return true,
        }
        false
    }
}

impl Drop for Controller {
    fn drop(&mut self) {
        self.timer.stop();
        if let Some(job) = self.running.take() {
            job.send(worker::Command::Stop(None));
            let _ = job.result.join();
        }
        let _ = self.bar.hide();
    }
}
