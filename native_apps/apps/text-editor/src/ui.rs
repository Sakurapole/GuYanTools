use super::*;
use guyantools_native_ui_kit_gpui::{theme_tokens, ButtonStyle::*};
fn glyph(icon: &'static str) -> Div {
    div()
        .font_family("Segoe MDL2 Assets")
        .text_size(px(15.))
        .child(icon)
}
fn row() -> Div {
    div().flex().items_center().flex_none()
}
impl Render for Editor {
    fn render(&mut self, w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = theme_tokens(self.theme);
        let d = self.doc();
        let dark = self.theme == ThemeMode::Dark;
        let muted = t.muted();
        let title = format!(
            "{}{} — 文本编辑器",
            if d.dirty() { "• " } else { "" },
            d.name
        );
        if w.window_title() != title {
            w.set_window_title(&title);
        }
        let rail = t
            .panel()
            .flex_none()
            .w(px(216.))
            .bg(rgb(t.surface_muted))
            .border_r_1()
            .border_color(t.divider())
            .child(
                row()
                    .h(px(72.))
                    .px_5()
                    .gap_3()
                    .child(
                        row()
                            .justify_center()
                            .size(px(34.))
                            .rounded(px(10.))
                            .bg(rgb(t.primary_action))
                            .text_color(rgb(0x1e465a))
                            .child(glyph("\u{e70f}")),
                    )
                    .child(
                        div()
                            .text_size(px(16.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("文本编辑器"),
                    ),
            )
            .child(
                row()
                    .px_5()
                    .h(px(46.))
                    .justify_between()
                    .text_color(muted)
                    .child(format!("文稿   {}", self.docs.len()))
                    .child(
                        t.button("new", Quiet)
                            .w(px(30.))
                            .h(px(30.))
                            .px_0()
                            .child(glyph("\u{e710}"))
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.create();
                                cx.notify();
                            })),
                    ),
            )
            .child(
                div()
                    .id("files")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .px_3()
                    .children(self.docs.iter().enumerate().map(|(idx, doc)| {
                        t.list_item(("file", idx), idx == self.active)
                            .mb_1()
                            .child(glyph("\u{e8a5}"))
                            .child(div().flex_1().truncate().child(doc.name.clone()))
                            .when(doc.dirty(), |s| {
                                s.child(div().size(px(7.)).rounded_full().bg(rgb(t.primary)))
                            })
                            .on_click(cx.listener(move |this, _, _, cx| {
                                if !this.busy {
                                    this.select(idx);
                                    cx.notify();
                                }
                            }))
                    })),
            )
            .child(
                div()
                    .mx_5()
                    .py_5()
                    .border_t_1()
                    .border_color(t.divider())
                    .flex()
                    .flex_col()
                    .gap_3()
                    .text_color(muted)
                    .text_size(px(12.))
                    .children(
                        [
                            ("新建文稿", "Ctrl + N"),
                            ("打开文件", "Ctrl + O"),
                            ("保存文件", "Ctrl + S"),
                            ("关闭文稿", "Ctrl + W"),
                        ]
                        .map(|(label, keys)| {
                            row()
                                .justify_between()
                                .child(label)
                                .child(div().font_family("Consolas").child(keys))
                        }),
                    ),
            );
        let toolbar = row()
            .h(px(72.))
            .px_6()
            .gap_2()
            .border_b_1()
            .border_color(t.divider())
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .child(
                        div()
                            .truncate()
                            .text_size(px(16.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(d.name.clone()),
                    )
                    .child(
                        div().truncate().text_size(px(12.)).text_color(muted).child(
                            d.path
                                .as_deref()
                                .and_then(|p| p.parent())
                                .map_or_else(|| "本地草稿".into(), |p| p.display().to_string()),
                        ),
                    ),
            )
            .child(
                t.button("theme", Quiet)
                    .child(glyph(if dark { "\u{e706}" } else { "\u{e708}" }))
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.theme = if this.theme == ThemeMode::Dark {
                            ThemeMode::Light
                        } else {
                            ThemeMode::Dark
                        };
                        cx.notify();
                    })),
            )
            .child(
                t.button("open", Secondary)
                    .child(glyph("\u{e8e5}"))
                    .child("打开")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.open(None, cx);
                        cx.notify();
                    })),
            )
            .child(
                t.button("save", Primary)
                    .child(glyph("\u{e74e}"))
                    .child("保存")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.save(cx);
                        cx.notify();
                    })),
            );
        let footer = row()
            .px_5()
            .h(px(38.))
            .gap_4()
            .border_t_1()
            .border_color(t.divider())
            .text_color(muted)
            .text_size(px(12.))
            .child(
                div()
                    .flex_1()
                    .truncate()
                    .when(self.failed, |s| {
                        s.text_color(rgb(if dark { 0xff9c9c } else { 0xdc2626 }))
                    })
                    .child(if !self.message.is_empty() {
                        self.message.clone()
                    } else if d.dirty() {
                        "●  未保存".into()
                    } else if d.path.is_some() {
                        "已保存".into()
                    } else {
                        "就绪".into()
                    }),
            )
            .child(format!(
                "第 {} 行，第 {} 列",
                d.row(d.cursor) + 1,
                d.col() + 1
            ))
            .child(format!("{} 字符", d.chars))
            .child(if d.eol == "\r\n" { "CRLF" } else { "LF" })
            .child("UTF-8");
        let body =
            t.panel()
                .flex_1()
                .child(toolbar)
                .when_some(self.closing, |s, closing| {
                    s.child(
                        row()
                            .px_5()
                            .py_2()
                            .bg(t.tint(0.1))
                            .gap_2()
                            .child(div().flex_1().child(match closing {
                                Closing::Tab => "此文稿尚未保存",
                                Closing::Window => "有未保存的文稿，确认退出？",
                            }))
                            .child(t.button("discard", Quiet).child("放弃更改").on_click(
                                cx.listener(|this, _, w, cx| {
                                    this.close(w, true);
                                    cx.notify();
                                }),
                            ))
                            .child(
                                t.button("cancel", Secondary)
                                    .debug_selector(|| "#cancel".into())
                                    .child("取消")
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        this.closing = None;
                                        cx.notify();
                                    })),
                            ),
                    )
                })
                .child(div().h(px(16.)))
                .child(self.surface(t, cx))
                .child(footer);
        div()
            .size_full()
            .flex()
            .bg(rgb(t.background))
            .font_family("Microsoft YaHei UI")
            .text_size(px(13.))
            .text_color(rgb(t.text))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key))
            .child(rail)
            .child(body)
    }
}
