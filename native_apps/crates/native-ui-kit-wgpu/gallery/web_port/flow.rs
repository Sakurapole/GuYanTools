//! A flexible text column followed by intrinsic, non-shrinking children.
//! All measurements and positions stay in logical pixels until Canvas paints.
use guyantools_native_ui_kit_wgpu::{Canvas, Color, Rect};

#[derive(Clone, Copy)]
pub(super) struct TextStyle {
    pub family: &'static str,
    pub weight: u16,
    pub size: f32,
    pub height: f32,
    pub ink: Color,
}

impl TextStyle {
    fn width(self, canvas: &Canvas, text: &str) -> f32 {
        canvas.styled_width(text, self.family, self.weight, self.size)
    }

    fn draw(self, canvas: &mut Canvas, text: &str, x: f32, y: f32) {
        let bounds = Rect::new(x, y, self.width(canvas, text), self.height);
        canvas.styled_label(text, bounds, self.family, self.weight, self.size, self.ink);
    }

    fn elide(self, canvas: &Canvas, text: &str, width: f32) -> String {
        if self.width(canvas, text) <= width {
            return text.to_owned();
        }
        let mut remaining = width - self.width(canvas, "…");
        if remaining < 0. {
            return String::new();
        }
        for (i, ch) in text.char_indices() {
            remaining -= self.width(canvas, &text[i..i + ch.len_utf8()]);
            if remaining < 0. {
                return format!("{}…", text[..i].trim_end());
            }
        }
        text.to_owned()
    }

    fn wrap(self, canvas: &Canvas, text: &str, width: f32) -> Vec<String> {
        if width <= 0. {
            return Vec::new();
        }
        let mut lines = Vec::new();
        let space = self.width(canvas, " ");
        let mut line = String::new();
        let mut used = 0.;
        for word in text.split_whitespace() {
            let measured = self.width(canvas, word);
            if !line.is_empty() && used + space + measured > width {
                lines.push(std::mem::take(&mut line));
                used = 0.;
            }
            if !line.is_empty() {
                line.push(' ');
                used += space;
            }
            if measured <= width {
                used += measured;
                line.push_str(word);
            } else {
                // Long runs without spaces (e.g. Chinese) can break at glyph boundaries.
                for (i, ch) in word.char_indices() {
                    let advance = self.width(canvas, &word[i..i + ch.len_utf8()]);
                    if !line.is_empty() && used + advance > width {
                        lines.push(std::mem::take(&mut line));
                        used = 0.;
                    }
                    if advance <= width {
                        line.push(ch);
                        used += advance;
                    }
                }
            }
        }
        if !line.is_empty() {
            lines.push(line);
        }
        lines
    }
}

pub(super) struct FlexRow {
    pub gap: f32,
    pub column_gap: f32,
    pub padding: [f32; 4],
    pub min_height: f32,
    pub align: f32,
    pub divider: f32,
    pub stroke: Color,
    pub title: TextStyle,
    pub description: TextStyle,
    pub trailing: TextStyle,
}

impl FlexRow {
    pub fn paint(
        &self,
        canvas: &mut Canvas,
        viewport: (f32, f32),
        width: f32,
        content: [&str; 3],
        child: (f32, f32),
    ) -> (f32, f32) {
        let [label, hint, value] = content;
        let [top, right, bottom, left] = self.padding;
        let start = (viewport.0 - width) / 2.;
        let x = start + left;
        let child_x = start + width - right - child.0;
        let value_width = self.trailing.width(canvas, value);
        let value_x = child_x - self.gap - value_width;
        let available = (value_x - x - if value.is_empty() { 0. } else { self.gap }).max(0.);
        let title = self.title.elide(canvas, label, available);
        let lines = self.description.wrap(canvas, hint, available);
        let hint_offset = if label.is_empty() {
            0.
        } else {
            self.title.height
        } + if lines.is_empty() {
            0.
        } else {
            self.column_gap
        };
        let column = hint_offset + lines.len() as f32 * self.description.height;
        let height = self
            .min_height
            .max(column)
            .max(child.1)
            .max(if value.is_empty() {
                0.
            } else {
                self.trailing.height
            });
        let y = (viewport.1 - height - top - bottom - self.divider) / 2. + top;
        let align = |h| y + (height - h) * self.align;
        let column_y = align(column);
        self.title.draw(canvas, &title, x, column_y);
        for (i, line) in lines.iter().enumerate() {
            self.description.draw(
                canvas,
                line,
                x,
                column_y + hint_offset + i as f32 * self.description.height,
            );
        }
        if !value.is_empty() {
            self.trailing
                .draw(canvas, value, value_x, align(self.trailing.height));
        }
        if self.divider > 0. && width > 0. {
            canvas.rounded_rect(
                Rect::new(start, y + height + bottom, width, self.divider),
                0.,
                self.stroke,
            );
        }
        (child_x, align(child.1))
    }
}
