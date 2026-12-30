//! A title is edited on its own card. Keep the original name and owner so a
//! delayed completion never changes another box or overwrites a remote rename.
use super::*;
use crate::{CardWindow, TitleEdit, TitleEnd};

pub(super) struct Editor {
    pub(super) id: Id,
    original: String,
    pub(super) ui: CardWindow,
    input: Option<isize>,
}

impl Drop for Editor {
    fn drop(&mut self) {
        let edit = self.ui.global::<TitleEdit>();
        edit.set_active(false);
        edit.set_draft("".into());
        edit.set_error("".into());
        #[cfg(windows)]
        if let Some(hwnd) = self.input {
            crate::surface::finish_title_input(hwnd);
        }
    }
}

impl Controller {
    pub(super) fn begin_rename(&mut self, card: &Card) -> Result<(), PlatformError> {
        self.cancel_drag();
        self.dissolve = None;
        self.rename = None;
        self.last_tab_click = None;
        let Some(widget) = self.widgets.get(&card.id) else {
            return Ok(());
        };
        let ui = widget.ui.clone_strong();
        let edit = ui.global::<TitleEdit>();
        edit.set_pending(TitleEnd::None);
        edit.set_draft(card.title.as_str().into());
        edit.set_error("".into());
        edit.set_active(true);
        ui.window().request_redraw();
        self.rename = Some(Editor {
            id: card.id,
            original: card.title.clone(),
            ui,
            input: None,
        });
        Ok(())
    }

    /// A tab switch can replace the visible surface in the same event batch
    /// as the second click. Focus only after its inline field has been drawn.
    #[cfg(windows)]
    pub(super) fn focus_rename(&mut self) {
        let Some(editor) = self.rename.as_mut().filter(|e| e.input.is_none()) else {
            return;
        };
        let Some(hwnd) = self.widgets.get(&editor.id).and_then(Widget::native_handle) else {
            return; // A Winit preview already handles its own keyboard focus.
        };
        if crate::surface::begin_title_input(hwnd) {
            editor.input = Some(hwnd);
        } else {
            self.rename = None;
            self.notice("无法获得键盘焦点，请重新双击名称", true);
        }
    }

    pub(super) fn poll_rename(&mut self) {
        let Some(editor) = self.rename.as_ref() else {
            return;
        };
        let id = editor.id;
        let Some(card) = self.layout.card(id).filter(|c| self.layout.shown(c)) else {
            self.rename = None;
            return;
        };
        let Some(widget) = self.widgets.get(&id) else {
            self.rename = None;
            return;
        };
        if self.read_only
            || self.hidden
            || !self.showing
            || card.title != editor.original
            || (editor.input.is_some() && widget.native_handle() != editor.input)
            || !widget.ui.global::<TitleEdit>().get_active()
        {
            self.rename = None;
            return;
        }
        let edit = editor.ui.global::<TitleEdit>();
        if edit.get_pending() == TitleEnd::None
            && platform::left_button_down()
            && platform::cursor().is_some_and(|cursor| !widget.hit(cursor))
        {
            edit.invoke_finish(TitleEnd::Blur);
        }
        let reason = edit.get_pending();
        if reason == TitleEnd::None {
            return;
        }
        if reason == TitleEnd::Cancel {
            self.rename = None;
            return;
        }
        let name = edit.get_draft();
        if self.busy || !label(&name, 32) {
            if reason == TitleEnd::Blur {
                self.rename = None;
            } else {
                edit.set_pending(TitleEnd::None);
                edit.set_error(
                    if self.busy {
                        "请稍后再保存"
                    } else {
                        "请输入 1 至 32 个字符"
                    }
                    .into(),
                );
            }
            return;
        }
        if name.trim() != editor.original {
            let panel = self.panel.global::<Desk>();
            if self.selected == id && panel.get_name() == editor.original {
                panel.set_name(name.trim().into());
            }
            self.layout.card_mut(id).unwrap().title = name.trim().into();
            self.sync_card_names();
            let stack = self.layout.stack(id).map(|s| s.members.clone());
            self.update_faces(|other| {
                other == id
                    || stack
                        .as_ref()
                        .is_some_and(|members| members.contains(&other))
            });
            self.save_later();
        }
        self.rename = None;
    }
}
