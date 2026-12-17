use super::*;
pub(super) use guyantools_native_ui_contract::menu::visible;
use guyantools_native_ui_contract::menu::{panels, MenuRow};

pub(crate) fn key_action(key: KeyCode, visible: bool) -> Option<Action> {
    use KeyCode::*;
    if !visible {
        return matches!(key, Enter | NumpadEnter | Space | ArrowDown | ArrowUp)
            .then(|| action("open", Value::Null));
    }
    let key = match key {
        ArrowDown => "ArrowDown",
        ArrowUp => "ArrowUp",
        ArrowLeft => "ArrowLeft",
        ArrowRight => "ArrowRight",
        Home => "Home",
        End => "End",
        Enter | NumpadEnter => "Enter",
        Space => " ",
        Escape => "Escape",
        _ => return None,
    };
    Some(action("menu-key", json!(key)))
}

impl Ui<'_> {
    pub(super) fn menu(&mut self) {
        let viewport = self.c.area;
        for (depth, panel) in panels(self.p, viewport.width, viewport.height)
            .iter()
            .enumerate()
        {
            let bounds = rect(panel.x, panel.y, panel.width, panel.height);
            self.popup(bounds);
            // Hit testing runs back to front. Even padding on an overlapping child must
            // block the parent underneath without counting as an outside click.
            self.s.targets.push(Target {
                bounds,
                intent: Intent::MenuPanel,
            });
            let icons = bounds.width >= 68. && panel.rows.iter().any(|row| !row.icon.is_empty());
            for row in &panel.rows {
                let height = row.height.min(bounds.height - row.y);
                if height <= 0. {
                    continue;
                }
                let bounds = bounds.row(row.y, height);
                self.s.targets.push(Target {
                    bounds,
                    intent: Intent::MenuRow {
                        depth,
                        index: row.index,
                        disabled: row.disabled || row.divider,
                    },
                });
                self.menu_row(bounds, row, icons);
            }
        }
    }

    fn menu_row(&mut self, r: Rect, row: &MenuRow, icons: bool) {
        let t = self.c.t;
        if row.divider {
            self.c.round(r.row((r.height - 1.) / 2., 1.), 0., t.border);
            return;
        }
        if row.active || row.expanded {
            self.c.round(
                r.sub(5., 0., r.width - 10., r.height),
                5.,
                t.primary.alpha(0.13),
            );
        }
        if r.height < 16. || r.width < 32. {
            return;
        }
        let ink = if row.disabled {
            t.text.alpha(0.38)
        } else if row.danger {
            t.danger
        } else {
            t.text
        };
        let start = if icons { 39. } else { 15. };
        if icons && !row.icon.is_empty() {
            self.c
                .text(r.sub(11., 0., 22., r.height), &row.icon, 15., ink, true);
        }
        let end = if row.branch { 34. } else { 15. };
        self.c.text(
            r.sub(start, 0., r.width - start - end, r.height),
            &row.label,
            14.,
            ink,
            false,
        );
        if row.branch {
            let (x, y) = (r.right() - 18., r.cy());
            let dx = if row.left { -2.25 } else { 2.25 };
            self.c.line(
                &[(x - dx, y - 4.5), (x + dx, y), (x - dx, y + 4.5)],
                1.5,
                ink,
            );
        }
    }
}
