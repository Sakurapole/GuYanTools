use guyantools_native_screenshot_contract::{Annotation, AnnotationTool, Point};

#[derive(Clone, Copy)]
struct Rgba {
    red: u8,
    green: u8,
    blue: u8,
    alpha: f32,
}

#[derive(Clone, Copy)]
struct Bounds {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

pub fn render_annotations_on_bgra(
    source: &[u8],
    width: u32,
    height: u32,
    annotations: &[Annotation],
) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 || source.len() != width as usize * height as usize * 4 {
        return Err("SCREENSHOT_IMAGE_BUFFER_INVALID".into());
    }
    let mut output = source.to_vec();
    for annotation in annotations {
        render_one(&mut output, width, height, annotation);
    }
    Ok(output)
}

fn render_one(buffer: &mut [u8], width: u32, height: u32, item: &Annotation) {
    if item.points.is_empty() || !item.stroke_width.is_finite() || item.stroke_width <= 0.0 {
        return;
    }
    let points: Vec<Point> = item
        .points
        .iter()
        .map(|point| Point {
            x: point.x.clamp(0.0, width.saturating_sub(1) as f64),
            y: point.y.clamp(0.0, height.saturating_sub(1) as f64),
        })
        .collect();
    let color = parse_color(&item.color, item.opacity.unwrap_or(1.0));
    let first = points[0];
    let last = *points.last().unwrap_or(&first);
    let radius = (item.stroke_width / 2.0).floor().max(0.0) as i32;
    let bounds = bounds_of(&points);

    match item.tool {
        AnnotationTool::Rect => {
            draw_line(
                buffer,
                width,
                height,
                Point {
                    x: bounds.left,
                    y: bounds.top,
                },
                Point {
                    x: bounds.right,
                    y: bounds.top,
                },
                color,
                radius,
            );
            draw_line(
                buffer,
                width,
                height,
                Point {
                    x: bounds.right,
                    y: bounds.top,
                },
                Point {
                    x: bounds.right,
                    y: bounds.bottom,
                },
                color,
                radius,
            );
            draw_line(
                buffer,
                width,
                height,
                Point {
                    x: bounds.right,
                    y: bounds.bottom,
                },
                Point {
                    x: bounds.left,
                    y: bounds.bottom,
                },
                color,
                radius,
            );
            draw_line(
                buffer,
                width,
                height,
                Point {
                    x: bounds.left,
                    y: bounds.bottom,
                },
                Point {
                    x: bounds.left,
                    y: bounds.top,
                },
                color,
                radius,
            );
        }
        AnnotationTool::Ellipse => draw_ellipse(buffer, width, height, bounds, color, radius),
        AnnotationTool::Arrow => {
            draw_line(buffer, width, height, first, last, color, radius);
            draw_arrow_head(buffer, width, height, first, last, color, radius);
        }
        AnnotationTool::Line | AnnotationTool::Pen => {
            draw_polyline(buffer, width, height, &points, color, radius)
        }
        AnnotationTool::Text => draw_text(
            buffer,
            width,
            height,
            first,
            item.text.as_deref().unwrap_or(""),
            item.font_size.unwrap_or(14.0),
            color,
        ),
        AnnotationTool::Number => draw_text(
            buffer,
            width,
            height,
            first,
            item.text.as_deref().unwrap_or("1"),
            item.font_size.unwrap_or(18.0),
            color,
        ),
        AnnotationTool::Mosaic => pixelate(buffer, width, height, bounds),
        AnnotationTool::Highlight => fill_rect(buffer, width, height, bounds, color),
    }
}

fn bounds_of(points: &[Point]) -> Bounds {
    Bounds {
        left: points
            .iter()
            .map(|point| point.x)
            .fold(f64::INFINITY, f64::min),
        top: points
            .iter()
            .map(|point| point.y)
            .fold(f64::INFINITY, f64::min),
        right: points
            .iter()
            .map(|point| point.x)
            .fold(f64::NEG_INFINITY, f64::max),
        bottom: points
            .iter()
            .map(|point| point.y)
            .fold(f64::NEG_INFINITY, f64::max),
    }
}

fn draw_polyline(
    buffer: &mut [u8],
    width: u32,
    height: u32,
    points: &[Point],
    color: Rgba,
    radius: i32,
) {
    if points.len() == 1 {
        paint_brush(
            buffer,
            width,
            height,
            points[0].x.round() as i32,
            points[0].y.round() as i32,
            color,
            radius,
        );
        return;
    }
    for pair in points.windows(2) {
        draw_line(buffer, width, height, pair[0], pair[1], color, radius);
    }
}

fn draw_arrow_head(
    buffer: &mut [u8],
    width: u32,
    height: u32,
    from: Point,
    to: Point,
    color: Rgba,
    radius: i32,
) {
    let angle = (to.y - from.y).atan2(to.x - from.x);
    let length = (radius as f64 * 5.0 + 4.0).max(8.0);
    for delta in [-std::f64::consts::PI / 6.0, std::f64::consts::PI / 6.0] {
        let point = Point {
            x: to.x - (angle + delta).cos() * length,
            y: to.y - (angle + delta).sin() * length,
        };
        draw_line(buffer, width, height, to, point, color, radius);
    }
}

fn draw_line(
    buffer: &mut [u8],
    width: u32,
    height: u32,
    from: Point,
    to: Point,
    color: Rgba,
    radius: i32,
) {
    let steps = (to.x - from.x)
        .abs()
        .max((to.y - from.y).abs())
        .ceil()
        .max(1.0) as usize;
    for step in 0..=steps {
        let t = step as f64 / steps as f64;
        paint_brush(
            buffer,
            width,
            height,
            (from.x + (to.x - from.x) * t).round() as i32,
            (from.y + (to.y - from.y) * t).round() as i32,
            color,
            radius,
        );
    }
}

fn draw_ellipse(
    buffer: &mut [u8],
    width: u32,
    height: u32,
    bounds: Bounds,
    color: Rgba,
    radius: i32,
) {
    let center_x = (bounds.left + bounds.right) / 2.0;
    let center_y = (bounds.top + bounds.bottom) / 2.0;
    let radius_x = ((bounds.right - bounds.left).abs() / 2.0).max(1.0);
    let radius_y = ((bounds.bottom - bounds.top).abs() / 2.0).max(1.0);
    let mut previous = Point {
        x: center_x + radius_x,
        y: center_y,
    };
    for step in 1..=180 {
        let theta = step as f64 / 180.0 * std::f64::consts::TAU;
        let current = Point {
            x: center_x + radius_x * theta.cos(),
            y: center_y + radius_y * theta.sin(),
        };
        draw_line(buffer, width, height, previous, current, color, radius);
        previous = current;
    }
}

fn paint_brush(
    buffer: &mut [u8],
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    color: Rgba,
    radius: i32,
) {
    for py in y - radius..=y + radius {
        for px in x - radius..=x + radius {
            set_pixel(buffer, width, height, px, py, color);
        }
    }
}

fn fill_rect(buffer: &mut [u8], width: u32, height: u32, bounds: Bounds, color: Rgba) {
    for y in bounds.top.floor() as i32..=bounds.bottom.ceil() as i32 {
        for x in bounds.left.floor() as i32..=bounds.right.ceil() as i32 {
            set_pixel(buffer, width, height, x, y, color);
        }
    }
}

fn pixelate(buffer: &mut [u8], width: u32, height: u32, bounds: Bounds) {
    let block = 8i32;
    let top = bounds.top.floor() as i32;
    let left = bounds.left.floor() as i32;
    let bottom = bounds.bottom.ceil() as i32;
    let right = bounds.right.ceil() as i32;
    for block_top in (top..=bottom).step_by(block as usize) {
        for block_left in (left..=right).step_by(block as usize) {
            let start_x = block_left.max(0);
            let start_y = block_top.max(0);
            let end_x = (block_left + block).min(width as i32);
            let end_y = (block_top + block).min(height as i32);
            if end_x <= start_x || end_y <= start_y {
                continue;
            }
            let mut blue = 0u64;
            let mut green = 0u64;
            let mut red = 0u64;
            let mut count = 0u64;
            for y in start_y..end_y {
                for x in start_x..end_x {
                    let offset = (y as u32 * width + x as u32) as usize * 4;
                    blue += buffer[offset] as u64;
                    green += buffer[offset + 1] as u64;
                    red += buffer[offset + 2] as u64;
                    count += 1;
                }
            }
            if count == 0 {
                continue;
            }
            let color = Rgba {
                red: (red / count) as u8,
                green: (green / count) as u8,
                blue: (blue / count) as u8,
                alpha: 1.0,
            };
            for y in start_y..end_y {
                for x in start_x..end_x {
                    set_pixel(buffer, width, height, x, y, color);
                }
            }
        }
    }
}

fn draw_text(
    buffer: &mut [u8],
    width: u32,
    height: u32,
    origin: Point,
    text: &str,
    font_size: f32,
    color: Rgba,
) {
    let scale = (font_size / 8.0).round().max(1.0) as i32;
    let mut x_offset = origin.x.round() as i32;
    let y_offset = origin.y.round() as i32;
    for character in text.to_uppercase().chars() {
        for (row_index, row) in glyph_rows(character).iter().enumerate() {
            for (column, value) in row.bytes().enumerate() {
                if value != b'1' {
                    continue;
                }
                let bounds = Bounds {
                    left: (x_offset + column as i32 * scale) as f64,
                    top: (y_offset + row_index as i32 * scale) as f64,
                    right: (x_offset + (column as i32 + 1) * scale - 1) as f64,
                    bottom: (y_offset + (row_index as i32 + 1) * scale - 1) as f64,
                };
                fill_rect(buffer, width, height, bounds, color);
            }
        }
        x_offset += 6 * scale;
    }
}

fn glyph_rows(character: char) -> Vec<&'static str> {
    match character {
        '0' => vec![
            "01110", "10001", "10011", "10101", "11001", "10001", "01110",
        ],
        '1' => vec![
            "00100", "01100", "00100", "00100", "00100", "00100", "01110",
        ],
        '2' => vec![
            "01110", "10001", "00001", "00010", "00100", "01000", "11111",
        ],
        '3' => vec![
            "11110", "00001", "00001", "01110", "00001", "00001", "11110",
        ],
        '4' => vec![
            "00010", "00110", "01010", "10010", "11111", "00010", "00010",
        ],
        '5' => vec![
            "11111", "10000", "10000", "11110", "00001", "00001", "11110",
        ],
        '6' => vec![
            "01110", "10000", "10000", "11110", "10001", "10001", "01110",
        ],
        '7' => vec![
            "11111", "00001", "00010", "00100", "01000", "01000", "01000",
        ],
        '8' => vec![
            "01110", "10001", "10001", "01110", "10001", "10001", "01110",
        ],
        '9' => vec![
            "01110", "10001", "10001", "01111", "00001", "00001", "01110",
        ],
        'A' => vec![
            "01110", "10001", "10001", "11111", "10001", "10001", "10001",
        ],
        'B' => vec![
            "11110", "10001", "10001", "11110", "10001", "10001", "11110",
        ],
        'C' => vec![
            "01111", "10000", "10000", "10000", "10000", "10000", "01111",
        ],
        'D' => vec![
            "11110", "10001", "10001", "10001", "10001", "10001", "11110",
        ],
        'E' => vec![
            "11111", "10000", "10000", "11110", "10000", "10000", "11111",
        ],
        'F' => vec![
            "11111", "10000", "10000", "11110", "10000", "10000", "10000",
        ],
        'G' => vec![
            "01111", "10000", "10000", "10111", "10001", "10001", "01111",
        ],
        'H' => vec![
            "10001", "10001", "10001", "11111", "10001", "10001", "10001",
        ],
        'I' => vec![
            "01110", "00100", "00100", "00100", "00100", "00100", "01110",
        ],
        'J' => vec![
            "00111", "00010", "00010", "00010", "10010", "10010", "01100",
        ],
        'K' => vec![
            "10001", "10010", "10100", "11000", "10100", "10010", "10001",
        ],
        'L' => vec![
            "10000", "10000", "10000", "10000", "10000", "10000", "11111",
        ],
        'M' => vec![
            "10001", "11011", "10101", "10101", "10001", "10001", "10001",
        ],
        'N' => vec![
            "10001", "11001", "10101", "10011", "10001", "10001", "10001",
        ],
        'O' => vec![
            "01110", "10001", "10001", "10001", "10001", "10001", "01110",
        ],
        'P' => vec![
            "11110", "10001", "10001", "11110", "10000", "10000", "10000",
        ],
        'Q' => vec![
            "01110", "10001", "10001", "10001", "10101", "10010", "01101",
        ],
        'R' => vec![
            "11110", "10001", "10001", "11110", "10100", "10010", "10001",
        ],
        'S' => vec![
            "01111", "10000", "10000", "01110", "00001", "00001", "11110",
        ],
        'T' => vec![
            "11111", "00100", "00100", "00100", "00100", "00100", "00100",
        ],
        'U' => vec![
            "10001", "10001", "10001", "10001", "10001", "10001", "01110",
        ],
        'V' => vec![
            "10001", "10001", "10001", "10001", "10001", "01010", "00100",
        ],
        'W' => vec![
            "10001", "10001", "10001", "10101", "10101", "10101", "01010",
        ],
        'X' => vec![
            "10001", "10001", "01010", "00100", "01010", "10001", "10001",
        ],
        'Y' => vec![
            "10001", "10001", "01010", "00100", "00100", "00100", "00100",
        ],
        'Z' => vec![
            "11111", "00001", "00010", "00100", "01000", "10000", "11111",
        ],
        ' ' => vec![
            "00000", "00000", "00000", "00000", "00000", "00000", "00000",
        ],
        _ => vec![
            "01110", "10001", "00001", "00010", "00100", "00000", "00100",
        ],
    }
}

fn set_pixel(buffer: &mut [u8], width: u32, height: u32, x: i32, y: i32, color: Rgba) {
    if x < 0 || y < 0 || x >= width as i32 || y >= height as i32 {
        return;
    }
    let index = (y as u32 * width + x as u32) as usize * 4;
    let inverse = 1.0 - color.alpha;
    buffer[index] =
        (color.blue as f32 * color.alpha + buffer[index] as f32 * inverse).round() as u8;
    buffer[index + 1] =
        (color.green as f32 * color.alpha + buffer[index + 1] as f32 * inverse).round() as u8;
    buffer[index + 2] =
        (color.red as f32 * color.alpha + buffer[index + 2] as f32 * inverse).round() as u8;
    buffer[index + 3] = 255;
}

fn parse_color(value: &str, opacity: f32) -> Rgba {
    let hex = value.trim_start_matches('#');
    let normalized = if hex.len() == 3 {
        hex.chars()
            .flat_map(|part| [part, part])
            .collect::<String>()
    } else {
        hex.to_string()
    };
    if normalized.len() != 6
        || !normalized
            .chars()
            .all(|character| character.is_ascii_hexdigit())
    {
        return Rgba {
            red: 255,
            green: 0,
            blue: 0,
            alpha: opacity.clamp(0.0, 1.0),
        };
    }
    let parse = |start: usize| u8::from_str_radix(&normalized[start..start + 2], 16).unwrap_or(0);
    Rgba {
        red: parse(0),
        green: parse(2),
        blue: parse(4),
        alpha: opacity.clamp(0.0, 1.0),
    }
}
