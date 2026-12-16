use super::*;
use guyantools_native_ui_kit_gpui::GpuiTheme;
use std::ops::Range;

const HEIGHT: f32 = 27.;
const GUTTER: f32 = 76.;

#[derive(Default)]
pub struct Viewport {
    pub rows: usize,
    pub reveal: bool,
    top: usize,
    left: Pixels,
    width: Pixels,
    drag: bool,
    visible: Vec<(Point<Pixels>, ShapedLine)>,
}

fn shape(text: &str, color: Hsla, font_size: f32, w: &mut Window) -> ShapedLine {
    w.text_system().shape_line(
        text.to_owned().into(),
        px(font_size),
        &[TextRun {
            len: text.len(),
            font: font("Consolas"),
            color,
            background_color: None,
            underline: None,
            strikethrough: None,
        }],
        None,
    )
}
impl Viewport {
    fn draw(
        &mut self,
        d: &Document,
        b: Bounds<Pixels>,
        t: GpuiTheme,
        focus: bool,
        w: &mut Window,
        cx: &mut App,
    ) {
        let row = d.row(d.cursor);
        let h = px(HEIGHT);
        let width = (b.size.width - px(GUTTER + 16.)).max(px(1.));
        let count = ((b.size.height / h).floor() as usize).max(1);
        let follow = self.reveal || self.rows != count || self.width != width;
        self.width = width;
        self.rows = count;
        if follow {
            self.top = self.top.min(row).max((row + 1).saturating_sub(count));
        }
        self.top = self.top.min(d.lines().saturating_sub(count));
        self.visible.clear();
        let mut longest = px(0.);
        for i in self.top..(self.top + count + 1).min(d.lines()) {
            let r = d.line(i);
            let line = shape(&d.text[r.clone()], rgb(t.text).into(), 16., w);
            longest = longest.max(line.width);
            if follow && i == row {
                let x = line.x_for_index(d.cursor - r.start);
                self.left = self.left.min(x).max(x - width + px(4.));
            }
            let y = b.top() + h * ((i - self.top) as f32);
            self.visible.push((point(b.left() + px(GUTTER), y), line));
        }
        self.left = self.left.min(longest - width + px(4.)).max(px(0.));
        self.reveal = false;
        let selection = d.selection();
        let mask = ContentMask {
            bounds: Bounds::new(
                point(b.left() + px(GUTTER - 2.), b.top()),
                size(width + px(4.), b.size.height),
            ),
        };
        for (offset, (p, line)) in self.visible.iter_mut().enumerate() {
            let i = self.top + offset;
            let r = d.line(i);
            p.x -= self.left;
            if i == row {
                w.paint_quad(fill(
                    Bounds::new(point(b.left(), p.y), size(b.size.width, h)),
                    t.tint(0.075),
                ));
                w.paint_quad(fill(
                    Bounds::new(point(b.left(), p.y), size(px(3.), h)),
                    rgb(t.primary),
                ));
            }
            let number = shape(
                &(i + 1).to_string(),
                if i == row {
                    rgb(t.primary).into()
                } else {
                    t.muted()
                },
                13.,
                w,
            );
            let _ = number.paint(point(b.left() + px(54.) - number.width, p.y), h, w, cx);
            w.with_content_mask(Some(mask.clone()), |w| {
                let x =
                    |index: usize| p.x + line.x_for_index(index.clamp(r.start, r.end) - r.start);
                if !selection.is_empty() && selection.start <= r.end && selection.end > r.start {
                    let a = x(selection.start);
                    let extra = if selection.end > r.end {
                        px(8.)
                    } else {
                        px(0.)
                    };
                    w.paint_quad(fill(
                        Bounds::new(point(a, p.y), size(x(selection.end) - a + extra, h)),
                        t.tint(0.32),
                    ));
                }
                let _ = line.paint(*p, h, w, cx);
                if let Some(mark) = &d.marked {
                    if mark.start < r.end && mark.end > r.start {
                        w.paint_quad(fill(
                            Bounds::new(
                                point(x(mark.start), p.y + h - px(2.)),
                                size(x(mark.end) - x(mark.start), px(1.)),
                            ),
                            rgb(t.primary),
                        ));
                    }
                }
                if focus && row == i {
                    w.paint_quad(fill(
                        Bounds::new(point(x(d.cursor), p.y + px(3.)), size(px(2.), h - px(6.))),
                        rgb(t.primary),
                    ));
                }
                if d.text.is_empty() {
                    let hint = shape("开始输入，或按 Ctrl + O 打开文本文件", t.muted(), 15., w);
                    let _ = hint.paint(point(p.x + px(6.), p.y), h, w, cx);
                }
            });
        }
        if longest > width {
            let thumb = (width * (width / longest)).max(px(22.));
            let x =
                b.left() + px(GUTTER) + (width - thumb) * (self.left / (longest - width + px(4.)));
            w.paint_quad(fill(
                Bounds::new(point(x, b.bottom() - px(5.)), size(thumb, px(3.))),
                t.muted().opacity(0.45),
            ));
        }
        if d.lines() > count {
            let thumb = (b.size.height * (count as f32 / d.lines() as f32)).max(px(22.));
            let y =
                b.top() + (b.size.height - thumb) * (self.top as f32 / (d.lines() - count) as f32);
            w.paint_quad(fill(
                Bounds::new(point(b.right() - px(8.), y), size(px(4.), thumb)),
                t.muted().opacity(0.45),
            ));
        }
    }
    fn hit(&self, p: Point<Pixels>, d: &Document) -> Option<usize> {
        let offset = (((p.y - self.visible.first()?.0.y) / px(HEIGHT)).floor() as usize)
            .min(self.visible.len() - 1);
        let (origin, line) = &self.visible[offset];
        if self.top + offset >= d.lines() {
            return None;
        }
        let r = d.line(self.top + offset);
        if &d.text[r.clone()] != line.text.as_ref() {
            return None;
        }
        Some(r.start + line.closest_index_for_x(p.x - origin.x))
    }
}
impl Editor {
    pub fn surface(&self, t: GpuiTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let entity = cx.entity();
        div()
            .id("editor")
            .debug_selector(|| "#editor".into())
            .flex_1()
            .min_h_0()
            .overflow_hidden()
            .cursor_text()
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, e: &MouseDownEvent, w, cx| {
                    w.focus(&this.focus);
                    if let Some(i) = this.view.hit(e.position, this.doc()) {
                        this.view.drag = true;
                        let d = this.doc_mut();
                        if e.click_count >= 2 {
                            let r = d.line(d.row(i));
                            d.jump(r.start, false);
                            d.jump(r.end, true);
                        } else {
                            d.jump(i, e.modifiers.shift);
                        }
                        this.edited(cx);
                    }
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _, _, _| this.view.drag = false),
            )
            .on_mouse_move(cx.listener(|this, e: &MouseMoveEvent, _, cx| {
                if this.view.drag && e.pressed_button == Some(MouseButton::Left) {
                    if let Some(i) = this.view.hit(e.position, this.doc()) {
                        this.doc_mut().jump(i, true);
                        this.edited(cx);
                    }
                }
            }))
            .on_scroll_wheel(cx.listener(|this, e: &ScrollWheelEvent, _, cx| {
                let delta = e.delta.pixel_delta(px(HEIGHT));
                if e.modifiers.shift {
                    this.view.left -= delta.y;
                } else {
                    this.view.left -= delta.x;
                    let lines = (delta.y / px(HEIGHT)).abs().ceil() as usize;
                    this.view.top = if delta.y > px(0.) {
                        this.view.top.saturating_sub(lines)
                    } else {
                        this.view.top.saturating_add(lines)
                    };
                }
                cx.notify();
            }))
            .child(
                canvas(
                    |_, _, _| (),
                    move |bounds, _, w, cx| {
                        let focus = entity.read(cx).focus.clone();
                        w.handle_input(
                            &focus,
                            ElementInputHandler::new(bounds, entity.clone()),
                            cx,
                        );
                        entity.update(cx, |this, cx| {
                            this.view.draw(
                                &this.docs[this.active],
                                bounds,
                                t,
                                focus.is_focused(w),
                                w,
                                cx,
                            )
                        });
                    },
                )
                .size_full(),
            )
    }
}
impl EntityInputHandler for Editor {
    fn text_for_range(
        &mut self,
        r: Range<usize>,
        actual: &mut Option<Range<usize>>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<String> {
        let d = self.doc();
        let bytes = d.bytes(r);
        *actual = Some(d.utf16(bytes.clone()));
        Some(d.text[bytes].to_owned())
    }
    fn selected_text_range(
        &mut self,
        _: bool,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<UTF16Selection> {
        let d = self.doc();
        Some(UTF16Selection {
            range: d.utf16(d.selection()),
            reversed: d.anchor > d.cursor,
        })
    }
    fn marked_text_range(&self, _: &mut Window, _: &mut Context<Self>) -> Option<Range<usize>> {
        let d = self.doc();
        d.marked.clone().map(|r| d.utf16(r))
    }
    fn unmark_text(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        self.doc_mut().marked = None;
        cx.notify();
    }
    fn replace_text_in_range(
        &mut self,
        r: Option<Range<usize>>,
        s: &str,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.doc_mut().replace(r, s, false, None);
        self.edited(cx);
    }
    fn replace_and_mark_text_in_range(
        &mut self,
        r: Option<Range<usize>>,
        s: &str,
        sel: Option<Range<usize>>,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.doc_mut().replace(r, s, true, sel);
        self.edited(cx);
    }
    fn bounds_for_range(
        &mut self,
        r: Range<usize>,
        _: Bounds<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<Bounds<Pixels>> {
        let d = self.doc();
        let bytes = d.bytes(r);
        let row = d.row(bytes.start);
        let range = d.line(row);
        let (p, line) = self.view.visible.get(row.checked_sub(self.view.top)?)?;
        let a = line.x_for_index(bytes.start - range.start);
        let b = line.x_for_index(bytes.end.min(range.end) - range.start);
        Some(Bounds::new(
            point(p.x + a, p.y),
            size((b - a).max(px(1.)), px(HEIGHT)),
        ))
    }
    fn character_index_for_point(
        &mut self,
        p: Point<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<usize> {
        let d = self.doc();
        let i = self.view.hit(p, d)?;
        Some(d.utf16(i..i).start)
    }
}
