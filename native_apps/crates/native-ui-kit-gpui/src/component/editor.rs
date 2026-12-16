use super::*;
use gpui::{
    canvas, fill, ClipboardItem, ElementInputHandler, EntityInputHandler, ShapedLine, TextRun,
    UTF16Selection,
};
use std::ops::Range as Span;

#[derive(Default)]
pub(super) struct Editor {
    pub(super) text: String,
    head: usize,
    anchor: usize,
    marked: Option<Span<usize>>,
    dirty: bool,
    password: bool,
    lines: Vec<(usize, Point<Pixels>, ShapedLine)>,
    selecting: bool,
    pub(super) dimensions: Option<gpui::Size<Pixels>>,
    pub(super) resize: Option<(Point<Pixels>, gpui::Size<Pixels>)>,
    scroll_y: f32,
    follow_caret: bool,
}
// GPUI communicates with the platform in UTF-16. Keep byte indices internally.
fn byte(s: &str, n: usize) -> usize {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > n {
            return i;
        }
    }
    s.len()
}
impl Editor {
    pub(super) fn sync(&mut self, text: String) {
        if self.text != text {
            let end = text.len();
            *self = Self {
                text,
                head: end,
                dimensions: self.dimensions,
                follow_caret: true,
                anchor: end,
                ..Default::default()
            }
        }
    }
    fn range(&self) -> Span<usize> {
        self.anchor.min(self.head)..self.anchor.max(self.head)
    }
    fn bytes(&self, r: Span<usize>) -> Span<usize> {
        byte(&self.text, r.start)..byte(&self.text, r.end.max(r.start))
    }
    fn units(&self, r: Span<usize>) -> Span<usize> {
        self.text[..r.start].encode_utf16().count()..self.text[..r.end].encode_utf16().count()
    }
    fn hit(&self, p: Point<Pixels>) -> usize {
        self.lines
            .iter()
            .rev()
            .find(|(_, pos, _)| p.y >= pos.y)
            .or(self.lines.first())
            .map(|(start, pos, line)| {
                let i = line.closest_index_for_x(p.x - pos.x);
                if self.password {
                    self.text
                        .char_indices()
                        .nth(i / 3)
                        .map_or(self.text.len(), |(b, _)| b)
                } else {
                    start + i
                }
            })
            .unwrap_or(0)
            .min(self.text.len())
    }
    fn move_to(&mut self, i: usize, extend: bool) {
        self.head = i;
        self.follow_caret = true;
        if !extend {
            self.anchor = i
        }
    }
}
impl NativeComponent {
    pub(super) fn editable(&self) -> bool {
        matches!(
            self.kind,
            Input | Textarea | Field | SuggestInput | CommandPalette
        ) || self.kind == FontPicker && self.open()
            || self.kind == ColorPicker && self.props["showInput"] != false
    }
    pub(super) fn edit_value(&self) -> String {
        self.get(
            if matches!(self.kind, CommandPalette | FontPicker) {
                "query"
            } else {
                "value"
            },
            "",
        )
    }
    pub(super) fn commit(&mut self, cx: &mut Cx) {
        if self.kind == ColorPicker {
            if self.editor.dirty {
                let draft = self.editor.text.trim().to_owned();
                if self.accept_color(&draft) {
                    self.editor.dirty = false;
                    self.send("change", json!(draft), cx)
                } else {
                    self.editor.sync(self.edit_value());
                    cx.notify()
                }
            }
            return;
        }
        if std::mem::take(&mut self.editor.dirty)
            && !matches!(self.kind, CommandPalette | FontPicker)
        {
            self.send("change", json!(self.editor.text), cx)
        }
    }
    fn replace(&mut self, range: Option<Span<usize>>, text: &str, cx: &mut Cx) -> Span<usize> {
        if self.yes("readOnly") || self.yes("readonly") || self.disabled() {
            return 0..0;
        }
        let text = if self.kind == Textarea {
            text.replace("\r\n", "\n")
        } else {
            text.replace(['\r', '\n'], "")
        };
        if self.props["type"] == "number"
            && text
                .chars()
                .any(|c| !c.is_ascii_digit() && !"+-.eE".contains(c))
        {
            return 0..0;
        }
        let e = &mut self.editor;
        let r = range
            .map(|r| e.bytes(r))
            .or(e.marked.take())
            .unwrap_or_else(|| e.range());
        let inserted = r.start..r.start + text.len();
        e.text.replace_range(r, &text);
        e.lines.clear();
        e.move_to(inserted.end, false);
        e.dirty = true;
        if self.kind == ColorPicker {
            let text = e.text.trim().to_owned();
            if self.accept_color(&text) && !text.is_empty() {
                self.editor.dirty = false;
                self.send("change", json!(text), cx)
            }
            cx.notify();
            return inserted;
        }
        let value = json!(e.text);
        self.send(
            if matches!(self.kind, CommandPalette | FontPicker) {
                "query"
            } else {
                "input"
            },
            value,
            cx,
        );
        inserted
    }
    pub(super) fn edit_key(&mut self, event: &KeyDownEvent, w: &mut Window, cx: &mut Cx) -> bool {
        let k = event.keystroke.key.as_str();
        let m = event.keystroke.modifiers;
        let cmd = m.control || m.platform;
        let secret = self.props["type"] == "password";
        let e = &mut self.editor;
        let r = e.range();
        let left = e.text[..e.head]
            .char_indices()
            .next_back()
            .map_or(0, |(i, _)| i);
        let right = e.head + e.text[e.head..].chars().next().map_or(0, char::len_utf8);
        match k {
            "escape" if self.kind == ColorPicker => {
                e.dirty = false;
                let value = self.edit_value();
                self.editor.sync(value)
            }
            "a" if cmd => {
                e.anchor = 0;
                e.head = e.text.len()
            }
            "c" | "x" if cmd => {
                if !secret && !r.is_empty() {
                    cx.write_to_clipboard(ClipboardItem::new_string(e.text[r].to_owned()));
                    if k == "x" {
                        self.replace(None, "", cx);
                    }
                }
            }
            "v" if cmd => {
                if let Some(text) = cx.read_from_clipboard().and_then(|c| c.text()) {
                    self.replace(None, &text, cx);
                }
            }
            "left" => e.move_to(
                if !m.shift && !r.is_empty() {
                    r.start
                } else {
                    left
                },
                m.shift,
            ),
            "right" => e.move_to(
                if !m.shift && !r.is_empty() {
                    r.end
                } else {
                    right
                },
                m.shift,
            ),
            "home" => e.move_to(e.text[..e.head].rfind('\n').map_or(0, |i| i + 1), m.shift),
            "end" => e.move_to(
                e.text[e.head..]
                    .find('\n')
                    .map_or(e.text.len(), |i| e.head + i),
                m.shift,
            ),
            "up" | "down" if self.kind == Textarea => {
                if let Some((start, pos, line)) =
                    e.lines.iter().rev().find(|(i, _, _)| *i <= e.head)
                {
                    let p = point(
                        pos.x + line.x_for_index(e.head - start),
                        pos.y + px(if k == "up" { -21. } else { 21. }),
                    );
                    e.move_to(e.hit(p), m.shift)
                }
            }
            "backspace" | "delete" => {
                if r.is_empty() {
                    e.anchor = if k == "backspace" { left } else { right }
                }
                self.replace(None, "", cx);
            }
            "enter" if self.kind == Textarea => {
                self.replace(None, "\n", cx);
            }
            "enter"
                if !matches!(self.kind, CommandPalette | FontPicker)
                    && !(self.kind == SuggestInput && self.open()) =>
            {
                self.commit(cx)
            }
            "space" => return true,
            _ => return false,
        }
        w.prevent_default();
        cx.stop_propagation();
        cx.notify();
        true
    }
    fn resize_axes(&self) -> (bool, bool) {
        if self.kind != Textarea || self.disabled() {
            return (false, false);
        }
        match self.props["resize"].as_str() {
            Some("none") => (false, false),
            Some("horizontal") => (true, false),
            Some("both") => (true, true),
            _ => (false, true),
        }
    }
    pub(super) fn resize_to(&mut self, position: Point<Pixels>, w: &Window, cx: &mut Cx) {
        let Some((start, initial)) = self.editor.resize else {
            return;
        };
        let (horizontal, vertical) = self.resize_axes();
        let delta = position - start;
        let mut dims = initial;
        let viewport = w.viewport_size();
        if horizontal {
            dims.width =
                (initial.width + delta.x).clamp(px(104.), (viewport.width - px(24.)).max(px(104.)))
        }
        if vertical {
            dims.height =
                (initial.height + delta.y).clamp(px(37.), (viewport.height - px(24.)).max(px(37.)))
        }
        self.editor.dimensions = Some(dims);
        cx.notify();
    }
    pub(super) fn editor(&self, w: &Window, cx: &Cx) -> Div {
        let t = self.theme;
        let focus = self.focus.is_focused(w);
        let entity = cx.entity();
        let handle = self.focus.clone();
        let height = if self.kind == Textarea {
            self.num("rows", 4.).clamp(1., 12.) * 21. + 16.
        } else {
            self.height()
        };
        let dimensions = self.editor.dimensions.unwrap_or(size(px(280.), px(height)));
        let (horizontal, vertical) = self.resize_axes();
        let surface = canvas(
            |_, _, _| (),
            move |bounds, _, w, cx| {
                w.handle_input(
                    &handle,
                    ElementInputHandler::new(bounds, entity.clone()),
                    cx,
                );
                entity.update(cx, |s, cx| {
                    let placeholder = s.get(
                        "placeholder",
                        if s.kind == ColorPicker { "#ffffff" } else { "" },
                    );
                    let password = s.props["type"] == "password";
                    let e = &mut s.editor;
                    e.password = password;
                    let selected = e.range();
                    e.lines.clear();
                    let empty = e.text.is_empty();
                    let value = if empty { &placeholder } else { &e.text };
                    let mut start = 0;
                    let caret_row = e.text[..e.head].matches('\n').count();
                    let page = f32::from(bounds.size.height);
                    let max_scroll = (value.split('\n').count() as f32 * 21. - page).max(0.);
                    if e.follow_caret {
                        let top = caret_row as f32 * 21.;
                        e.scroll_y = e.scroll_y.min(top).max(top + 21. - page);
                        e.follow_caret = false;
                    }
                    e.scroll_y = e.scroll_y.clamp(0., max_scroll);
                    for (index, raw) in value.split('\n').enumerate() {
                        let shown = if password && !empty {
                            "•".repeat(raw.chars().count())
                        } else {
                            raw.to_owned()
                        };
                        let run = TextRun {
                            len: shown.len(),
                            font: w.text_style().font(),
                            color: rgb(if empty { t.muted } else { t.text }).into(),
                            background_color: None,
                            underline: None,
                            strikethrough: None,
                        };
                        let line = w
                            .text_system()
                            .shape_line(shown.into(), px(14.), &[run], None);
                        let x = |i: usize| {
                            let offset = i.saturating_sub(start).min(raw.len());
                            line.x_for_index(if password && !empty {
                                raw[..offset].chars().count() * 3
                            } else {
                                offset
                            })
                        };
                        let shift = (x(e.head) - bounds.size.width + px(3.)).max(px(0.));
                        let pos = point(
                            bounds.left() - shift,
                            bounds.top() + px(index as f32 * 21. - e.scroll_y),
                        );
                        if focus && index == caret_row && selected.is_empty() {
                            w.paint_quad(fill(
                                Bounds::new(
                                    point(pos.x + x(e.head), pos.y),
                                    size(px(1.5), px(20.)),
                                ),
                                rgb(t.primary),
                            ))
                        }
                        if focus && !selected.is_empty() {
                            w.paint_quad(fill(
                                Bounds::new(
                                    point(pos.x + x(selected.start), pos.y),
                                    size(x(selected.end) - x(selected.start), px(21.)),
                                ),
                                rgb(mix(t.surface, t.primary, 0.32)),
                            ))
                        }
                        let _ = line.paint(pos, px(21.), w, cx);
                        if !empty {
                            e.lines.push((start, pos, line))
                        }
                        start += raw.len() + 1;
                    }
                });
            },
        )
        .size_full();
        div()
            .relative()
            .w(dimensions.width)
            .h(dimensions.height)
            .px(px(10.))
            .py(px((height - 21.).min(14.) / 2. - 1.))
            .rounded(px(6.))
            .bg(rgb(t.surface))
            .border_1()
            .border_color(rgb(
                if self.yes("invalid")
                    || !self.get("error", "").is_empty()
                    || self.kind == ColorPicker && !self.accept_color(self.editor.text.trim())
                {
                    t.danger
                } else if focus {
                    t.primary
                } else {
                    t.border
                },
            ))
            .cursor_text()
            .child(div().size_full().overflow_hidden().child(surface))
            .when(self.kind == Textarea, |d| {
                d.on_scroll_wheel(cx.listener(|s, event: &gpui::ScrollWheelEvent, _, cx| {
                    s.editor.follow_caret = false;
                    s.editor.scroll_y -= f32::from(event.delta.pixel_delta(px(21.)).y);
                    cx.notify()
                }))
            })
            .when(horizontal || vertical, |d| {
                d.child(
                    center()
                        .absolute()
                        .bottom_0()
                        .right_0()
                        .size(px(15.))
                        .id("resize")
                        .debug_selector(|| "#resize".into())
                        .text_color(rgb(t.muted))
                        .cursor(if horizontal && vertical {
                            gpui::CursorStyle::ResizeUpLeftDownRight
                        } else if vertical {
                            gpui::CursorStyle::ResizeUpDown
                        } else {
                            gpui::CursorStyle::ResizeLeftRight
                        })
                        .child("◢")
                        .on_mouse_down(
                            MouseButton::Left,
                            cx.listener(move |s, e: &gpui::MouseDownEvent, w, cx| {
                                cx.stop_propagation();
                                w.focus(&s.focus);
                                s.editor.resize = Some((e.position, dimensions));
                                cx.notify()
                            }),
                        ),
                )
            })
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|s, e: &gpui::MouseDownEvent, w, cx| {
                    w.focus(&s.focus);
                    let editor = &mut s.editor;
                    editor.selecting = true;
                    if e.click_count > 1 {
                        editor.anchor = 0;
                        editor.head = editor.text.len()
                    } else {
                        editor.move_to(editor.hit(e.position), e.modifiers.shift)
                    }
                    cx.notify()
                }),
            )
            .on_mouse_move(cx.listener(|s, e: &gpui::MouseMoveEvent, _, cx| {
                if s.editor.selecting {
                    s.editor.move_to(s.editor.hit(e.position), true);
                    cx.notify()
                }
            }))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|s, _, _, _| s.editor.selecting = false),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|s, _, _, _| s.editor.selecting = false),
            )
    }
}
impl EntityInputHandler for NativeComponent {
    fn text_for_range(
        &mut self,
        r: Span<usize>,
        actual: &mut Option<Span<usize>>,
        _: &mut Window,
        _: &mut Cx,
    ) -> Option<String> {
        let e = &self.editor;
        let r = e.bytes(r);
        *actual = Some(e.units(r.clone()));
        Some(e.text[r].into())
    }
    fn selected_text_range(
        &mut self,
        _: bool,
        _: &mut Window,
        _: &mut Cx,
    ) -> Option<UTF16Selection> {
        let e = &self.editor;
        Some(UTF16Selection {
            range: e.units(e.range()),
            reversed: e.head < e.anchor,
        })
    }
    fn marked_text_range(&self, _: &mut Window, _: &mut Cx) -> Option<Span<usize>> {
        self.editor.marked.clone().map(|r| self.editor.units(r))
    }
    fn unmark_text(&mut self, _: &mut Window, cx: &mut Cx) {
        self.editor.marked = None;
        cx.notify()
    }
    fn replace_text_in_range(
        &mut self,
        r: Option<Span<usize>>,
        text: &str,
        _: &mut Window,
        cx: &mut Cx,
    ) {
        self.replace(r, text, cx);
    }
    fn replace_and_mark_text_in_range(
        &mut self,
        r: Option<Span<usize>>,
        text: &str,
        next: Option<Span<usize>>,
        _: &mut Window,
        cx: &mut Cx,
    ) {
        let r = self.replace(r, text, cx);
        if !r.is_empty() {
            let e = &mut self.editor;
            if let Some(next) = next {
                e.head = r.start + byte(&e.text[r.clone()], next.end);
                e.anchor = r.start + byte(&e.text[r.clone()], next.start)
            }
            e.marked = Some(r)
        }
    }
    fn bounds_for_range(
        &mut self,
        r: Span<usize>,
        bounds: Bounds<Pixels>,
        _: &mut Window,
        _: &mut Cx,
    ) -> Option<Bounds<Pixels>> {
        let e = &self.editor;
        let i = byte(&e.text, r.start);
        Some(
            e.lines
                .iter()
                .rev()
                .find(|(start, _, _)| *start <= i)
                .map_or(bounds, |(start, pos, line)| {
                    Bounds::new(
                        point(pos.x + line.x_for_index(i - start), pos.y),
                        size(px(1.), px(21.)),
                    )
                }),
        )
    }
    fn character_index_for_point(
        &mut self,
        p: Point<Pixels>,
        _: &mut Window,
        _: &mut Cx,
    ) -> Option<usize> {
        let i = self.editor.hit(p);
        Some(self.editor.units(0..i).end)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn utf16_round_trip() {
        let mut e = Editor::default();
        e.sync("a🍏界".into());
        assert_eq!(e.bytes(1..3), 1..5);
        assert_eq!(e.units(1..5), 1..3);
        assert_eq!(e.bytes(2..99), 1..8);
    }
}
