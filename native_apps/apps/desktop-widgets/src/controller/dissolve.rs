//! The desktop menu owns a transient confirmation, independent of both settings
//! surfaces. A modeless window keeps the engine's event and persistence loops live.
use super::*;
use crate::DissolveWindow;
use std::{cell::Cell, rc::Rc};

pub(super) struct Dissolve {
    id: Id,
    title: String,
    pub(super) ui: DissolveWindow,
    result: Rc<Cell<Option<bool>>>,
    #[cfg(windows)]
    pending_focus: bool,
}

impl Drop for Dissolve {
    fn drop(&mut self) {
        let _ = self.ui.hide();
    }
}

impl Controller {
    pub(super) fn ask_dissolve(&mut self, card: &Card) -> Result<(), PlatformError> {
        if card.surface || !self.layout.shown(card) || self.busy || self.read_only {
            return Ok(());
        }
        self.cancel_drag();
        self.rename = None;
        self.dissolve = None;
        let ui = DissolveWindow::new()?;
        view::theme(&ui, self.images.host_dark);
        ui.global::<UiTheme>().set_reduced_motion(!self.motion());
        ui.set_box_name(card.title.as_str().into());
        let remaining = self
            .layout
            .cards
            .iter()
            .any(|other| other.id != card.id && other.kind == Kind::Desktop && other.visible);
        let archived = self
            .groups
            .get(&card.id)
            .is_some_and(|group| group.items.iter().any(|(item, _)| item.archived.is_some()));
        let release = if remaining {
            "图标将回到桌面，指向此盒的整理规则将移除。"
        } else {
            "将恢复系统桌面图标，并移除指向此盒的整理规则。"
        };
        let files = if archived {
            "文件不会移动，已归档文件仍在「桌面收纳」。"
        } else {
            "文件不会移动或删除。"
        };
        ui.set_explanation(format!("{release}{files}").into());

        let result = Rc::new(Cell::new(None));
        let choice = result.clone();
        ui.on_finish(move |confirmed| choice.set(Some(confirmed)));
        let closing = result.clone();
        ui.window().on_close_requested(move || {
            closing.set(Some(false));
            slint::CloseRequestResponse::KeepWindowShown
        });
        let screen = selected(&self.screens, &card.pos.monitor);
        let rect = self
            .widgets
            .get(&card.id)
            .and_then(|widget| widget.placed)
            .unwrap_or_else(|| screen.fit(&card.pos, self.layout.options.adapt));
        let width = screen.physical(384);
        let height = screen.physical(182);
        let work = screen.work;
        ui.window().set_position(slint::PhysicalPosition::new(
            (rect.x + (rect.w - width) / 2).clamp(work.x, work.x + (work.w - width).max(0)),
            (rect.y + (rect.h - height) / 2).clamp(work.y, work.y + (work.h - height).max(0)),
        ));
        ui.show()?;
        ui.invoke_start();
        self.dissolve = Some(Dissolve {
            id: card.id,
            title: card.title.clone(),
            ui,
            result,
            #[cfg(windows)]
            pending_focus: true,
        });
        Ok(())
    }

    pub(super) fn poll_dissolve(&mut self) -> Result<(), PlatformError> {
        let Some(prompt) = self.dissolve.as_mut() else {
            return Ok(());
        };
        let id = prompt.id;
        if self.hidden
            || !self.showing
            || self.read_only
            || self.busy
            || !self.layout.card(id).is_some_and(|card| {
                card.kind == Kind::Desktop
                    && !card.surface
                    && card.title == prompt.title
                    && self.layout.shown(card)
            })
        {
            self.dissolve = None;
            return Ok(());
        }
        #[cfg(windows)]
        if prompt.pending_focus && platform::focus_editor(prompt.ui.window()) {
            prompt.pending_focus = false;
            view::window_material(&prompt.ui, self.images.host_material);
            prompt.ui.invoke_start();
        }
        let Some(confirmed) = prompt.result.take() else {
            return Ok(());
        };
        self.dissolve = None;
        if confirmed {
            self.cancel_drag();
            self.cancel_assignment();
            self.edit("dissolve-box", id as i32, "", None)?;
        }
        Ok(())
    }
}
