//! Manual assignments are staged in memory. Filter changes, Escape and a
//! directory refresh must never implicitly apply a partial selection.
use super::*;
use crate::{organizer, AssignmentRow};
use slint::{Model, VecModel};

pub(super) struct Assignment {
    target: Id,
    changes: BTreeMap<String, bool>,
}

impl Controller {
    pub(super) fn refresh_choices(&self) {
        let Some(draft) = &self.assignment else {
            return;
        };
        let d = self.panel.global::<Desk>();
        let query = d.get_query().trim().to_lowercase();
        let mut count = 0;
        let classifier = organizer::Classifier::new(&self.layout);
        let mut rows = vec![];
        for item in &self.snapshot.desktop.entries {
            if item.archived.is_some() || (item.hidden && !self.layout.options.hidden) {
                continue;
            }
            let key = item.assignment_key();
            let checked = draft
                .changes
                .get(key.as_ref())
                .copied()
                .unwrap_or_else(|| self.layout.pins.get(key.as_ref()) == Some(&draft.target));
            count += i32::from(checked);
            if !query.is_empty() && !item.name.to_lowercase().contains(&query) {
                continue;
            }
            let route = classifier.classify(item);
            let origin = self
                .layout
                .card(route.target)
                .map_or("桌面项目", |c| c.title.as_str());
            rows.push(AssignmentRow {
                name: item.name.as_str().into(),
                key: key.as_ref().into(),
                checked,
                directory: item.directory,
                origin: if item.shared {
                    format!("公共 · {origin}").into()
                } else {
                    origin.into()
                },
            });
        }
        d.set_assigned(count);
        d.set_choices(view::model(rows));
    }

    pub(super) fn cancel_assignment(&mut self) {
        self.assignment = None;
        let d = self.panel.global::<Desk>();
        d.set_assigning(false);
        d.set_query("".into());
    }

    pub(super) fn assign_action(
        &mut self,
        key: &str,
        value: i32,
        name: &str,
    ) -> Result<(), PlatformError> {
        let d = self.panel.global::<Desk>();
        if key == "assign" {
            if self
                .layout
                .card(self.selected)
                .is_some_and(|c| c.kind == Kind::Desktop)
            {
                self.assignment = Some(Assignment {
                    target: self.selected,
                    changes: BTreeMap::new(),
                });
                d.set_query("".into());
                d.set_assign_error("".into());
                d.set_assigning(true);
                self.refresh_choices();
                self.scan();
            }
            return Ok(());
        }
        let Some(draft) = &mut self.assignment else {
            return Ok(());
        };
        if draft.target != self.selected || key == "cancel-assign" {
            self.cancel_assignment();
            return Ok(());
        }
        d.set_assign_error("".into());
        match key {
            "filter-assign" => {
                d.set_query(name.into());
                self.refresh_choices();
            }
            "mark-assign" => {
                let rows = d.get_choices();
                let Some(rows) = rows.as_any().downcast_ref::<VecModel<AssignmentRow>>() else {
                    return Ok(());
                };
                let i = value as usize;
                if let Some(mut row) = rows.row_data(i).filter(|r| r.key == name) {
                    row.checked = !row.checked;
                    draft.changes.insert(row.key.to_string(), row.checked);
                    d.set_assigned(d.get_assigned() + if row.checked { 1 } else { -1 });
                    rows.set_row_data(i, row);
                }
            }
            "select-results" => {
                for row in d.get_choices().iter() {
                    draft.changes.insert(row.key.to_string(), value == 1);
                }
                self.refresh_choices();
            }
            "apply-assign" => {
                let mut next = self.layout.clone();
                let mut changed = 0;
                for item in &self.snapshot.desktop.entries {
                    if item.archived.is_some() || (item.hidden && !next.options.hidden) {
                        continue;
                    }
                    let key = item.assignment_key();
                    let Some(&include) = draft.changes.get(key.as_ref()) else {
                        continue;
                    };
                    let selected = next.pins.get(key.as_ref()) == Some(&draft.target);
                    if include == selected {
                        continue;
                    }
                    if include {
                        next.pins.insert(key.into_owned(), draft.target);
                    } else {
                        next.pins.remove(key.as_ref());
                    }
                    changed += 1;
                }
                if let Err(message) = next.validate() {
                    d.set_assign_error(message.into());
                    return Ok(());
                }
                self.cancel_assignment();
                if changed > 0 {
                    self.layout = next;
                    if let Some(w) = self.widgets.get_mut(&self.selected) {
                        w.nav = Navigation::default();
                    }
                    self.invalidate_move();
                    self.rebuild()?;
                    self.save_later();
                }
                self.notice(&format!("已调整 {changed} 项分组，文件位置保持不变"), false);
            }
            _ => (),
        }
        Ok(())
    }
}
