use super::*;
use chrono::{Datelike, Local, Months, NaiveDate, TimeZone};
impl Ui<'_> {
    pub(super) fn form(&mut self) {
        let p = self.p;
        let t = self.c.t;
        let h = self.height();
        let visible = open(p) || self.k == CommandPalette;
        let value = text(p, "value", "");
        let placeholder = text(p, "placeholder", "");
        if matches!(self.k, Input | Textarea | Field) {
            let multi = self.k == Textarea;
            let height = if multi {
                num(p, "rows", 4.).clamp(1., 14.) * 22. + 16.
            } else {
                h
            };
            let mut r = self.area(320., height);
            if let Some(mut resized) = self.s.resized.filter(|_| multi) {
                let viewport = self.c.area.inset(16.);
                resized.width = resized.width.min(viewport.width);
                resized.height = resized.height.min(viewport.height);
                resized.x = resized.x.min(viewport.right() - resized.width);
                resized.y = resized.y.min(viewport.bottom() - resized.height);
                r = resized;
            }
            if multi {
                self.s.wheel_area = Some(r);
            }
            if self.k == Field {
                let horizontal = p["layout"] == "horizontal";
                let title = format!(
                    "{}{}",
                    text(p, "label", ""),
                    if p["required"] == true { " *" } else { "" }
                );
                let field = self.area(
                    if horizontal { 420. } else { 320. },
                    if horizontal { h + 28. } else { h + 58. },
                );
                self.c
                    .label(field.row(0., if horizontal { h } else { 26. }), &title);
                r = if horizontal {
                    field.sub(128., 0., field.width - 128., h)
                } else {
                    field.row(30., h)
                };
                let error = text(p, "error", "");
                let hint = r.row(h + 4., 22.);
                if error.is_empty() {
                    self.c.muted(hint, text(p, "hint", ""))
                } else {
                    self.c.text(hint, error, 13., t.danger, false)
                }
            }
            self.editor(r, placeholder, multi);
            if multi
                && matches!(
                    text(p, "resize", "vertical"),
                    "both" | "horizontal" | "vertical"
                )
            {
                let edge = r.sub(r.width - 17., r.height - 17., 16., 16.);
                self.hit(edge, Intent::Resize(r));
                for d in [5., 9.] {
                    self.c.line(
                        &[
                            (r.right() - d - 4., r.bottom() - 4.),
                            (r.right() - 4., r.bottom() - d - 4.),
                        ],
                        1.,
                        t.text.alpha(0.4),
                    );
                }
            }
            return;
        }
        let list = match self.k {
            SuggestInput => "suggestions",
            CommandPalette => "items",
            _ => "options",
        };
        let filter = if self.k == Select {
            ""
        } else if self.k == SuggestInput {
            value
        } else {
            text(p, "query", "")
        }
        .to_lowercase();
        let matches = array(p, list)
            .iter()
            .filter(|item| {
                label(item).to_lowercase().contains(&filter)
                    || text(item, "keywords", "").to_lowercase().contains(&filter)
            })
            .collect::<Vec<_>>();
        let command = self.k == CommandPalette;
        let font = self.k == FontPicker;
        let cap = (((self.c.area.height - 138.) / 34.) as usize).clamp(1, 7);
        let popup_height = if !visible {
            0.
        } else {
            match self.k {
                DatePicker | DateTimePicker => {
                    if self.k == DateTimePicker && p["mode"] != "date" {
                        348.
                    } else {
                        276.
                    }
                }
                TimePicker => 112.,
                ColorPicker => self.color_height(),
                _ => matches.len().clamp(1, cap) as f32 * 34. + 14. + if font { 42. } else { 0. },
            }
        };
        let width = if command {
            390.
        } else if matches!(self.k, DatePicker | DateTimePicker) {
            304.
        } else {
            286.
        };
        let group_height = if command { h + 7. + popup_height } else { h };
        let mut r = self.area(width, group_height).row(0., h);
        if visible && !command {
            r.y =
                r.y.min(self.c.area.height - popup_height - h - 20.)
                    .max(10.);
        }
        let panel = r.row(h + 7., popup_height);
        if matches!(self.k, SuggestInput | CommandPalette) {
            self.editor(r, placeholder, false)
        } else {
            let hot = self.hit(r, click("activate"));
            self.c.round(r, 7., t.surface);
            self.c
                .border(r, 7., if hot || visible { t.primary } else { t.border });
            let mut left = 12.;
            let right = if p["clearable"] == true && !value.is_empty() {
                self.button(
                    r.sub(r.width - 54., 4., 22., h - 8.),
                    "×",
                    "ghost",
                    click("clear"),
                );
                56.
            } else {
                30.
            };
            if self.k == ColorPicker {
                let current = if visible {
                    self.s.edit.value.clone()
                } else {
                    value.to_owned()
                };
                self.paint_swatch(r.sub(10., (h - 18.) / 2., 18., 18.), &current);
                left += 26.;
                self.c.muted(r.row(-25., 22.), text(p, "label", ""))
            }
            let chosen = array(p, list)
                .iter()
                .find(|v| option(v) == p["value"])
                .map(label)
                .unwrap_or(value);
            let stamp = p["value"]
                .as_i64()
                .and_then(|ms| Local.timestamp_millis_opt(ms).single())
                .map(|d| d.format("%Y-%m-%d %H:%M").to_string());
            let chosen = stamp.as_deref().unwrap_or(chosen);
            let b = r.sub(left, 0., r.width - left - right, h);
            if font {
                self.c.font(value)
            }
            if chosen.is_empty() {
                self.c.muted(b, placeholder)
            } else {
                self.c.label(b, chosen)
            }
            self.c.family = None;
            let (x, y) = (r.right() - 16., r.cy());
            let d = if visible { -2. } else { 2. };
            self.c
                .line(&[(x - 4., y - d), (x, y + d), (x + 4., y - d)], 1.6, t.text);
        }
        if !visible {
            return;
        }
        self.popup(panel);
        self.s.wheel_area = Some(panel);
        let b = panel.inset(7.);
        match self.k {
            ColorPicker => self.color_panel(b),
            DatePicker | TimePicker | DateTimePicker => self.calendar(b),
            _ => {
                let offset = if font {
                    self.editor(b.row(0., 34.), "Search fonts", false);
                    42.
                } else {
                    0.
                };
                if matches.is_empty() {
                    self.c.muted(b.row(offset, 34.), "No results")
                }
                self.s.limit = matches.len().saturating_sub(cap);
                self.s.scroll = self.s.scroll.min(self.s.limit);
                for (i, item) in matches
                    .into_iter()
                    .skip(self.s.scroll)
                    .take(cap)
                    .enumerate()
                {
                    let row = b.row(offset + i as f32 * 34., 34.);
                    let selected = option(item) == p["value"];
                    let disabled = item["disabled"] == true;
                    let intent = if command {
                        emit("activate", item["id"].clone())
                    } else {
                        emit("change", option(item))
                    };
                    if !disabled && self.hit(row, intent) || selected {
                        self.c.round(row, 6., t.primary.alpha(0.12))
                    }
                    let content = if command {
                        format!("{}   {}", text(item, "icon", ""), label(item))
                    } else {
                        label(item).to_owned()
                    };
                    if font {
                        self.c.font(label(item))
                    }
                    self.c.text(
                        row.sub(10., 0., row.width - 38., 34.),
                        &content,
                        14.,
                        if disabled { t.text.alpha(0.35) } else { t.text },
                        false,
                    );
                    self.c.family = None;
                    if selected {
                        controls::check(self.c, row.sub(row.width - 26., 0., 20., 34.), t.primary)
                    }
                }
            }
        }
    }
    pub(super) fn editor(&mut self, r: Rect, placeholder: &str, multi: bool) {
        let t = self.c.t;
        let focused = self.s.focus == Some(self.s.targets.len());
        let hot = self.hit(
            r,
            if self.k == ColorPicker {
                Intent::ColorEdit
            } else {
                Intent::Edit
            },
        );
        self.c.round(r, 7., t.surface);
        self.c.border(
            r,
            7.,
            if !text(self.p, "error", "").is_empty() {
                t.danger
            } else if hot {
                t.primary
            } else {
                t.border
            },
        );
        let mut inner = r.inset(10.);
        if self.p["type"] == "search" {
            self.c.center(r.sub(5., 0., 24., r.height), "⌕");
            inner.x += 21.;
            inner.width -= 21.
        }
        let edit = &self.s.edit;
        let mut chars = edit.value.chars().collect::<Vec<_>>();
        let mut caret = edit.selection.head;
        let range = edit.selection.range();
        if let Some(pre) = &edit.composition {
            caret = range.start + pre.chars().count();
            chars.splice(range.clone(), pre.chars());
        }
        if self.p["type"] == "password" {
            chars.fill('•')
        }
        let mut lines = vec![];
        let mut start = 0;
        let mut width = 0.;
        for (i, ch) in chars.iter().enumerate() {
            let cw = measure(&ch.to_string(), 14.);
            if *ch == '\n' || (multi && width + cw > inner.width) {
                lines.push((start, i));
                start = i + usize::from(*ch == '\n');
                width = 0.;
            }
            width += cw;
        }
        lines.push((start, chars.len()));
        let rows = if multi {
            ((r.height - 14.) / 22.).max(1.) as usize
        } else {
            1
        };
        let active = lines.iter().rposition(|&(i, _)| i <= caret).unwrap_or(0);
        self.s.limit = lines.len().saturating_sub(rows);
        if multi {
            self.s.visual_lines.clone_from(&lines);
        }
        if focused && !self.s.manual_scroll {
            self.s.scroll = self
                .s
                .scroll
                .clamp((active + 1).saturating_sub(rows), active)
        }
        for (n, (mut start, end)) in lines
            .into_iter()
            .skip(self.s.scroll.min(self.s.limit))
            .take(rows)
            .enumerate()
        {
            let row = if multi {
                rect(inner.x, r.y + 7. + n as f32 * 22., inner.width, 22.)
            } else {
                inner
            };
            let length = |a: usize, b: usize| measure(&chars[a..b].iter().collect::<String>(), 14.);
            if !multi && focused {
                let mut w = length(start, caret.min(end));
                while start < caret && w > row.width - 2. {
                    w -= length(start, start + 1);
                    start += 1
                }
            }
            let line = chars[start..end].iter().collect::<String>();
            if focused && range.start < end && range.end > start && edit.composition.is_none() {
                let x = length(start, range.start.max(start));
                let w = length(range.start.max(start), range.end.min(end));
                self.c.round(
                    rect(row.x + x, row.cy() - 10., w.min(row.width - x), 20.),
                    2.,
                    t.primary.alpha(0.28),
                )
            }
            if chars.is_empty() {
                self.c.muted(row, placeholder)
            } else {
                self.c.label(row, &line)
            }
            if focused && n + self.s.scroll == active {
                let x = length(start, caret.min(end));
                self.c
                    .round(rect(row.x + x, row.cy() - 9., 1.4, 18.), 0., t.primary)
            }
            self.s.edit_lines.push((row, start, line));
        }
    }
    fn calendar(&mut self, r: Rect) {
        let p = self.p;
        let t = self.c.t;
        let date_only = self.k == DatePicker || p["mode"] == "date";
        let (date, time) = date_time(p);
        let selected = if self.s.date.is_empty() {
            date
        } else {
            self.s.date.parse().unwrap_or(date)
        };
        let time = self.s.time.unwrap_or(time);
        if self.k != TimePicker {
            let first = date.with_day(1).unwrap();
            let offset = Months::new(self.s.month.unsigned_abs());
            let month = if self.s.month >= 0 {
                first.checked_add_months(offset)
            } else {
                first.checked_sub_months(offset)
            }
            .unwrap_or(first);
            self.button(r.sub(0., 0., 32., 32.), "‹", "ghost", Intent::Month(-1));
            self.button(
                r.sub(r.width - 32., 0., 32., 32.),
                "›",
                "ghost",
                Intent::Month(1),
            );
            self.c
                .center(r.row(0., 32.), &month.format("%B %Y").to_string());
            let w = r.width / 7.;
            for (i, d) in ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
                .iter()
                .enumerate()
            {
                self.c.text(
                    r.sub(i as f32 * w, 34., w, 24.),
                    d,
                    12.,
                    t.text.alpha(0.6),
                    true,
                )
            }
            for day in 1..=31 {
                let Some(d) = month.with_day(day) else { break };
                let i = month.weekday().num_days_from_monday() + day - 1;
                let cell = r
                    .sub((i % 7) as f32 * w, 60. + (i / 7) as f32 * 33., w, 32.)
                    .inset(1.);
                let s = d.to_string();
                let enabled = [("min", true), ("max", false)].iter().all(|(k, min)| {
                    text(p, k, "").get(..10).is_none_or(|limit| {
                        if *min {
                            s.as_str() >= limit
                        } else {
                            s.as_str() <= limit
                        }
                    })
                });
                let intent = if date_only {
                    emit("change", date_value(p, d, time, true))
                } else {
                    Intent::Day(s)
                };
                let hot = enabled && self.hit(cell, intent);
                let active = selected == d && !p["value"].is_null() && p["value"] != ""
                    || self.s.date == d.to_string();
                if active || hot {
                    self.c.round(
                        cell,
                        6.,
                        if active {
                            t.primary
                        } else {
                            t.primary.alpha(0.12)
                        },
                    )
                }
                self.c.text(
                    cell,
                    &day.to_string(),
                    13.,
                    if !enabled {
                        t.text.alpha(0.25)
                    } else if active {
                        Color(1., 1., 1., 1.)
                    } else {
                        t.text
                    },
                    true,
                );
            }
        }
        if !date_only {
            let b = r.row(r.height - 78., 78.);
            let step = num(p, "minuteStep", 5.).clamp(1., 59.) as i32;
            for (i, (n, delta)) in [(time / 60, 60), (time % 60, step)].into_iter().enumerate() {
                let x = 12. + i as f32 * 78.;
                self.button(
                    b.sub(x, 0., 56., 24.),
                    "+",
                    "ghost",
                    Intent::Time(time, delta),
                );
                self.c.center(b.sub(x, 25., 56., 28.), &format!("{n:02}"));
                self.button(
                    b.sub(x, 54., 56., 24.),
                    "−",
                    "ghost",
                    Intent::Time(time, -delta),
                );
            }
            self.c.center(b.sub(69., 25., 20., 28.), ":");
            let v = if self.k == TimePicker {
                json!(format!("{:02}:{:02}", time / 60, time % 60))
            } else {
                date_value(p, selected, time, false)
            };
            self.button(
                b.sub(b.width - 76., 22., 70., 34.),
                "OK",
                "primary",
                emit("change", v),
            );
        }
    }
}
fn date_time(p: &Value) -> (NaiveDate, i32) {
    let value = text(p, "value", "");
    let stamp = p["value"]
        .as_i64()
        .and_then(|n| Local.timestamp_millis_opt(n).single())
        .map(|d| d.format("%Y-%m-%dT%H:%M").to_string());
    let value = stamp.as_deref().unwrap_or(value);
    let date = value
        .get(..10)
        .and_then(|v| v.parse().ok())
        .unwrap_or_else(|| Local::now().date_naive());
    let mut parts = value
        .get(11..)
        .unwrap_or(value)
        .split(':')
        .map(|v| v.parse::<i32>().unwrap_or(0));
    (
        date,
        parts.next().unwrap_or(0).clamp(0, 23) * 60 + parts.next().unwrap_or(0).clamp(0, 59),
    )
}
fn date_value(p: &Value, date: NaiveDate, time: i32, date_only: bool) -> Value {
    let time = if date_only { 0 } else { time };
    let dt = date
        .and_hms_opt(time as u32 / 60, time as u32 % 60, 0)
        .unwrap();
    match text(p, "valueFormat", "") {
        "timestamp" => json!(Local
            .from_local_datetime(&dt)
            .earliest()
            .map(|d| d.timestamp_millis())),
        "date" => json!(date.to_string()),
        _ if date_only => json!(date.to_string()),
        "sql" => json!(dt.format("%Y-%m-%d %H:%M:%S").to_string()),
        _ => json!(dt.format("%Y-%m-%dT%H:%M").to_string()),
    }
}
