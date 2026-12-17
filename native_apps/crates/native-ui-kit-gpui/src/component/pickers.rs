use super::*;
use chrono::{Datelike, Local, NaiveDateTime, TimeZone};

fn local_input(value: &Value) -> String {
    if let Some(ms) = value.as_i64() {
        return Local
            .timestamp_millis_opt(ms)
            .single()
            .map(|d| d.format("%Y-%m-%dT%H:%M").to_string())
            .unwrap_or_default();
    }
    let raw = value.as_str().unwrap_or_default().trim();
    match raw.split_once(['T', ' ']) {
        Some((date, time)) => format!("{date}T{}", time.get(..5).unwrap_or(time)),
        None => raw.to_owned(),
    }
}

pub(super) fn serialize(props: &Value, value: &Value) -> Option<Value> {
    let format = props["valueFormat"]
        .as_str()
        .filter(|v| !v.is_empty())
        .unwrap_or(if props["valueType"] == "timestamp" {
            "timestamp"
        } else {
            "datetime-local"
        });
    let local = local_input(value);
    if local.is_empty() {
        return Some(if format == "timestamp" {
            Value::Null
        } else {
            json!("")
        });
    }
    let (date, time) = local.split_once("T").unwrap_or((&local, "00:00"));
    if props["mode"] == "date" || format == "date" {
        return Some(json!(date));
    }
    let combined = format!("{date}T{time}");
    Some(match format {
        "timestamp" => {
            let dt = NaiveDateTime::parse_from_str(&combined, "%Y-%m-%dT%H:%M").ok()?;
            // Match Date in repeated local hours. A skipped wall time advances by the gap.
            let instant = Local.from_local_datetime(&dt).earliest().or_else(|| {
                let previous = dt.checked_sub_signed(chrono::Duration::days(1))?;
                let offset = *Local.from_local_datetime(&previous).earliest()?.offset();
                Some(
                    offset
                        .from_local_datetime(&dt)
                        .single()?
                        .with_timezone(&Local),
                )
            })?;
            json!(instant.timestamp_millis())
        }
        "sql" => json!(format!("{date} {time}:00")),
        _ => json!(combined),
    })
}

fn days(year: i32, month: i32) -> i32 {
    match month {
        2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}
fn weekday(year: i32, month: i32) -> i32 {
    let y = year - i32::from(month < 3);
    (y + y / 4 - y / 100 + y / 400 + [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4][month as usize - 1] + 1)
        .rem_euclid(7)
}
fn adjacent((y, m): (i32, i32), delta: i32) -> (i32, i32) {
    let i = (y * 12 + m - 1 + delta).clamp(12, 119999);
    (i / 12, i % 12 + 1)
}
impl NativeComponent {
    pub(super) fn picker(&self, w: &Window, cx: &Cx) -> Div {
        let t = self.theme;
        let raw = if self.kind == DateTimePicker {
            local_input(&self.props["value"])
        } else {
            self.get("value", "")
        };

        let time_only = self.kind == TimePicker || self.props["mode"] == "time";
        let date_only = self.kind == DatePicker || self.props["mode"] == "date";
        let (date, time) = raw
            .split_once(['T', ' '])
            .map(|(d, t)| (d, t.get(..5).unwrap_or(t)))
            .unwrap_or(if time_only {
                ("", raw.as_str())
            } else {
                (raw.as_str(), "00:00")
            });
        let width = if self.open() && !time_only && !date_only {
            430.
        } else {
            280.
        };
        let trigger = row()
            .w_full()
            .child(self.trigger(
                if raw.is_empty() {
                    self.get("placeholder", "Choose…")
                } else {
                    if date_only {
                        date.to_owned()
                    } else if self.kind == DateTimePicker {
                        format!("{date}  {time}")
                    } else {
                        raw.clone()
                    }
                },
                cx,
            ))
            .when(
                (self.yes("clearable") || self.yes("allowEmpty")) && !raw.is_empty(),
                |d| {
                    d.child(self.click(
                        center().size(px(24.)).rounded_full().child("×"),
                        "clear",
                        "clear",
                        Value::Null,
                        cx,
                    ))
                },
            );
        let mut root = column().w(px(width)).gap_1().child(trigger);
        if !self.open() {
            return root;
        }
        let mut panel = self
            .panel()
            .shadow_md()
            .max_h((w.viewport_size().height - px(74.)).max(px(100.)));
        {
            let mut body = row().items_start();
            if !time_only {
                body = body.child(self.calendar(date, time, date_only, cx));
            }
            if !date_only {
                let step = (self.num("minuteStep", 1.) as usize).clamp(1, 60);
                let (h, m) = time.split_once(":").unwrap_or(("09", "00"));
                let today = Local::now().format("%Y-%m-%d").to_string();
                let date = if date.is_empty() { &today } else { date };
                for (name, n, step) in [("hour", 24, 1), ("minute", 60, step)] {
                    let clock = column()
                        .gap_1()
                        .flex_1()
                        .id(name)
                        .h(px(224.))
                        .overflow_y_scroll()
                        .children((0..n).step_by(step).map(|i| {
                            let token = format!("{i:02}");
                            let v = if name == "hour" {
                                format!("{token}:{m}")
                            } else {
                                format!("{h}:{token}")
                            };
                            let selected = v == time;
                            let button = center()
                                .h(px(28.))
                                .flex_none()
                                .rounded_md()
                                .child(token)
                                .when(selected, |d| {
                                    d.bg(rgb(t.primary_action)).text_color(rgb(t.action_text))
                                });
                            self.click(
                                button,
                                format!("{name}-{i}"),
                                "change",
                                json!(if time_only { v } else { format!("{date}T{v}") }),
                                cx,
                            )
                        }));
                    body = body.child(clock);
                }
            }
            panel = panel.child(body);
        }
        root = root.child(panel.id("picker-panel").overflow_y_scroll());
        root
    }
    fn calendar(&self, date: &str, time: &str, date_only: bool, cx: &Cx) -> Div {
        let t = self.theme;
        let mut parts = date.split("-");
        let mut next = || parts.next()?.parse::<i32>().ok();
        let (year, month) = self.month.unwrap_or_else(|| {
            (
                next().unwrap_or_else(|| Local::now().year()).clamp(1, 9999),
                next()
                    .unwrap_or_else(|| Local::now().month() as i32)
                    .clamp(1, 12),
            )
        });
        let nav = |id: &'static str, amount, mark: &'static str| {
            center()
                .id(id)
                .size(px(26.))
                .rounded_md()
                .cursor_pointer()
                .hover(move |d| d.bg(rgb(t.surface_muted)))
                .child(mark)
                .on_click(cx.listener(move |s, _, _, cx| {
                    s.month = Some(adjacent((year, month), amount));
                    cx.notify()
                }))
        };
        let mut grid = column()
            .gap_1()
            .w(px(252.))
            .child(
                row()
                    .justify_between()
                    .child(nav("prev", -1, "‹"))
                    .child(title(format!("{year:04} / {month:02}")))
                    .child(nav("next", 1, "›")),
            )
            .child(
                row().gap_0().children(
                    ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]
                        .map(|s| center().w(px(36.)).child(self.subtle(s.into()))),
                ),
            );
        let first = weekday(year, month);
        let count = days(year, month);
        for week in 0..(first + count + 6) / 7 {
            grid = grid.child(row().gap_0().children((0..7).map(|i| {
                let day = week * 7 + i + 1 - first;
                let cell = center().w(px(36.)).h(px(28.)).rounded_md();
                if day < 1 || day > count {
                    return cell.into_any_element();
                }
                let d = format!("{year:04}-{month:02}-{day:02}");
                let selected = d == date;
                let value = if date_only { d } else { format!("{d}T{time}") };
                let cell = cell.child(day.to_string()).when(selected, |d| {
                    d.bg(rgb(t.primary_action)).text_color(rgb(t.action_text))
                });
                if self.props["min"]
                    .as_str()
                    .is_some_and(|min| value.as_str() < min)
                    || self.props["max"]
                        .as_str()
                        .is_some_and(|max| !max.is_empty() && value.as_str() > max)
                {
                    return cell.opacity(0.3).into_any_element();
                }
                self.click(cell, format!("day-{day}"), "change", json!(value), cx)
                    .into_any_element()
            })))
        }
        grid
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn leap_year_and_rollover() {
        assert_eq!(days(2000, 2), 29);
        assert_eq!(days(2100, 2), 28);
        assert_eq!(weekday(2024, 1), 1);
        assert_eq!(adjacent((2026, 12), 1), (2027, 1));
    }
}
