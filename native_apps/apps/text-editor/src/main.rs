#![cfg_attr(windows, windows_subsystem = "windows")]
mod document;
pub mod document_core;
mod editor;
mod files;
mod ui;

use document::Document;
use editor::Viewport;
use gpui::{prelude::*, *};
use guyantools_app_sdk::{AppEvent, GuyanApp, WindowAction};
use guyantools_native_ui_kit_gpui::{set_window_visible, ThemeMode};
use std::{path::PathBuf, time::Duration};

#[derive(Clone, Copy)]
enum Closing {
    Tab,
    Window,
}

struct Editor {
    sdk: GuyanApp,
    preview: bool,
    theme: ThemeMode,
    focus: FocusHandle,
    docs: Vec<Document>,
    active: usize,
    untitled: usize,
    view: Viewport,
    busy: bool,
    message: String,
    failed: bool,
    closing: Option<Closing>,
}

impl Editor {
    fn new(
        sdk: GuyanApp,
        preview: bool,
        file: Option<PathBuf>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let focus = cx.focus_handle();
        window.focus(&focus);
        let weak = cx.weak_entity();
        window.on_window_should_close(cx, move |_, cx| {
            weak.update(cx, |this, cx| this.should_close_window(cx))
                .unwrap_or(true)
        });
        if !preview {
            let events = sdk.clone();
            cx.spawn_in(window, async move |weak, cx| loop {
                cx.background_executor()
                    .timer(Duration::from_millis(35))
                    .await;
                while let Some(event) = events.try_recv() {
                    if weak
                        .update_in(cx, |this, w, cx| this.event(event, w, cx))
                        .is_err()
                    {
                        return;
                    }
                }
                if weak.upgrade().is_none() {
                    break;
                }
            })
            .detach();
        }
        let mut editor = Self {
            sdk,
            preview,
            theme: ThemeMode::Light,
            focus,
            docs: vec![Document::new("未命名 1.txt".into(), None, String::new())],
            active: 0,
            untitled: 1,
            view: Viewport::default(),
            busy: false,
            message: String::new(),
            failed: false,
            closing: None,
        };
        if let Some(path) = file {
            editor.open(Some(path), cx);
        }
        editor
    }
    fn should_close_window(&mut self, cx: &mut Context<Self>) -> bool {
        if self.docs.iter().any(Document::dirty) {
            self.closing = Some(Closing::Window);
            cx.notify();
            return false;
        }
        true
    }
    fn event(&mut self, event: AppEvent, w: &mut Window, cx: &mut Context<Self>) {
        match event {
            AppEvent::Theme(mode) => {
                self.theme = if mode == "dark" {
                    ThemeMode::Dark
                } else {
                    ThemeMode::Light
                }
            }
            AppEvent::Window(WindowAction::Close) => {
                if self.should_close_window(cx) {
                    w.remove_window();
                } else {
                    self.show(w);
                }
                return;
            }
            AppEvent::Disconnected => {
                w.remove_window();
                return;
            }
            AppEvent::Window(WindowAction::Hide) => {
                set_window_visible(w, false);
            }
            AppEvent::Window(WindowAction::Show | WindowAction::Focus) => self.show(w),
            AppEvent::Command { id, .. } if id == "open" => self.show(w),
            _ => return,
        }
        cx.notify();
    }
    fn show(&mut self, w: &mut Window) {
        // The host can start a GUI process hidden before its first window exists.
        if self.preview {
            w.activate_window();
        } else {
            set_window_visible(w, true);
        }
        w.focus(&self.focus);
    }
    fn doc(&self) -> &Document {
        &self.docs[self.active]
    }
    fn doc_mut(&mut self) -> &mut Document {
        &mut self.docs[self.active]
    }
    fn select(&mut self, index: usize) {
        self.active = index;
        self.view = Viewport::default();
        self.message.clear();
        self.failed = false;
        self.closing = None;
    }
    fn create(&mut self) {
        if self.busy {
            return;
        }
        self.untitled += 1;
        self.docs.push(Document::new(
            format!("未命名 {}.txt", self.untitled),
            None,
            String::new(),
        ));
        self.select(self.docs.len() - 1);
    }
    fn close(&mut self, w: &mut Window, discard: bool) {
        if self.busy {
            return;
        }
        if !discard && self.doc().dirty() {
            self.closing = Some(Closing::Tab);
            return;
        }
        if discard && matches!(self.closing, Some(Closing::Window)) {
            w.remove_window();
            return;
        }
        self.docs.remove(self.active);
        if self.docs.is_empty() {
            self.create();
        } else {
            self.select(self.active.min(self.docs.len() - 1));
        }
    }
    fn edited(&mut self, cx: &mut Context<Self>) {
        self.closing = None;
        self.view.reveal = true;
        if !self.busy {
            self.message.clear();
            self.failed = false;
        }
        cx.notify();
    }
    fn key(&mut self, e: &KeyDownEvent, w: &mut Window, cx: &mut Context<Self>) {
        let k = &e.keystroke;
        let extend = k.modifiers.shift;
        let ctrl = k.modifiers.control || k.modifiers.platform;
        if k.modifiers.alt {
            return;
        }
        let rows = self.view.rows.max(1) as isize;
        let d = self.doc_mut();
        match (ctrl, k.key.as_str()) {
            (true, "o" | "s" | "n" | "w" | "c" | "x" | "v" | "tab") => {
                if !self.busy {
                    match k.key.as_str() {
                        "o" => self.open(None, cx),
                        "s" => self.save(cx),
                        "n" => self.create(),
                        "w" => self.close(w, false),
                        "tab" => self.select((self.active + 1) % self.docs.len()),
                        key => self.clipboard(key, cx),
                    }
                }
                cx.stop_propagation();
                cx.notify();
                return;
            }
            (true, "a") => {
                d.jump(0, false);
                d.jump(d.text.len(), true);
            }
            (true, "z") => d.history(extend),
            (true, "y") => d.history(true),
            (_, "home") => d.jump(
                if ctrl {
                    0
                } else {
                    d.line(d.row(d.cursor)).start
                },
                extend,
            ),
            (_, "end") => d.jump(
                if ctrl {
                    d.text.len()
                } else {
                    d.line(d.row(d.cursor)).end
                },
                extend,
            ),
            (false, "left" | "right") => d.horizontal(k.key == "right", extend),
            (false, "up") => d.vertical(-1, extend),
            (false, "down") => d.vertical(1, extend),
            (false, "pageup") => d.vertical(-rows, extend),
            (false, "pagedown") => d.vertical(rows, extend),
            (false, "backspace" | "delete") => d.delete(k.key == "delete"),
            (false, "enter") => d.insert(d.eol),
            (false, "tab") => d.insert("    "),
            (false, "escape") => d.jump(d.cursor, false),
            _ => return,
        }
        cx.stop_propagation();
        self.edited(cx);
    }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let preview = args.next().as_deref() == Some(std::ffi::OsStr::new("--preview"));
    let file = if preview {
        args.next().map(PathBuf::from)
    } else {
        None
    };
    let sdk = if preview {
        GuyanApp::preview()
    } else {
        GuyanApp::connect()?
    };
    Application::new().run(move |cx| {
        cx.on_window_closed(|cx| cx.quit()).detach();
        let bounds = Bounds::centered(None, size(px(1060.), px(692.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                window_min_size: Some(size(px(720.), px(448.))),
                titlebar: Some(TitlebarOptions {
                    title: Some("文本编辑器 · GuYanTools".into()),
                    ..Default::default()
                }),
                ..Default::default()
            },
            move |w, cx| cx.new(|cx| Editor::new(sdk, preview, file, w, cx)),
        )
        .expect("无法创建编辑器窗口");
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{AppEvent, Closing, Editor, GuyanApp, PathBuf, WindowAction};
    use gpui::{Modifiers, TestAppContext};
    #[gpui::test]
    async fn typing_selecting_switching_and_cancelling_save_keep_text(cx: &mut TestAppContext) {
        let (view, cx) =
            cx.add_window_view(|w, cx| Editor::new(GuyanApp::preview(), true, None, w, cx));
        assert!(!cx.did_prompt_for_new_path());
        assert!(cx.debug_bounds("#editor").is_some());
        cx.simulate_input("测试🎈");
        cx.simulate_keystrokes("shift-left backspace enter");
        cx.simulate_input("next");
        cx.simulate_keystrokes("ctrl-n ctrl-tab ctrl-s");
        assert!(cx.did_prompt_for_new_path());
        cx.simulate_new_path_selection(|_| None);
        cx.run_until_parked();
        cx.update(|_, cx| {
            let editor = view.read(cx);
            assert_eq!(editor.docs.len(), 2);
            assert_eq!(editor.doc().text, "测试\nnext");
            assert!(editor.doc().dirty());
            assert_eq!(editor.message, "已取消");
            assert!(!editor.busy);
        });
        cx.simulate_keystrokes("ctrl-w");
        let cancel = cx.debug_bounds("#cancel").unwrap();
        cx.simulate_click(cancel.center(), Modifiers::none());
        cx.update(|_, cx| assert!(view.read(cx).closing.is_none()));
    }
    #[gpui::test]
    async fn host_and_titlebar_guard_dirty_background_document(cx: &mut TestAppContext) {
        let (view, cx) =
            cx.add_window_view(|w, cx| Editor::new(GuyanApp::preview(), true, None, w, cx));
        cx.update(|_, cx| view.update(cx, |this, cx| assert!(this.should_close_window(cx))));
        cx.simulate_input("后台草稿");
        cx.simulate_keystrokes("ctrl-n");
        for host in [true, false] {
            cx.update(|w, cx| {
                view.update(cx, |this, cx| {
                    assert!(!this.doc().dirty());
                    if host {
                        // Repeated requests must never count as confirmation.
                        for _ in 0..2 {
                            this.event(AppEvent::Window(WindowAction::Close), w, cx);
                        }
                    } else {
                        assert!(!this.should_close_window(cx));
                    }
                    assert!(matches!(this.closing, Some(Closing::Window)));
                })
            });
            cx.run_until_parked();
            let cancel = cx.debug_bounds("#cancel").unwrap();
            cx.simulate_click(cancel.center(), Modifiers::none());
            cx.update(|_, cx| {
                let editor = view.read(cx);
                assert!(editor.closing.is_none());
                assert_eq!(editor.docs[0].text, "后台草稿");
                assert!(editor.docs[0].dirty());
            });
        }
    }
    #[gpui::test]
    async fn closing_clean_tab_never_discards_unsaved_sibling(cx: &mut TestAppContext) {
        let (view, cx) =
            cx.add_window_view(|w, cx| Editor::new(GuyanApp::preview(), true, None, w, cx));
        cx.simulate_input("草稿");
        cx.simulate_keystrokes("ctrl-n");
        cx.update(|_, cx| view.update(cx, |this, _| this.closing = Some(super::Closing::Window)));
        cx.simulate_keystrokes("ctrl-w");
        cx.update(|_, cx| {
            let editor = view.read(cx);
            assert_eq!(editor.docs.len(), 1);
            assert_eq!(editor.doc().text, "草稿");
            assert!(editor.closing.is_none());
        });
    }
    #[gpui::test]
    async fn failed_open_leaves_draft_intact(cx: &mut TestAppContext) {
        let (view, cx) =
            cx.add_window_view(|w, cx| Editor::new(GuyanApp::preview(), true, None, w, cx));
        cx.simulate_input("保留");
        cx.update(|_, cx| view.update(cx, |this, cx| this.open(Some(PathBuf::new()), cx)));
        cx.run_until_parked();
        cx.update(|_, cx| {
            let editor = view.read(cx);
            assert!(editor.failed && !editor.busy);
            assert_eq!(editor.doc().text, "保留");
        });
    }
}
