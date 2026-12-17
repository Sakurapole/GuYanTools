use super::{foundation, kit::ThemeMode};
use gpui::{div, prelude::*, px, Div};

/// A spread-only CSS shadow is an outline, not a zero-blur Gaussian shadow.
/// Keep it out of flex measurement and pointer hit testing.
pub fn ring(mode: ThemeMode, radius: f32) -> Div {
    let effect = foundation::focus(mode);
    let spread = effect.spread_radius;
    div()
        .absolute()
        .top(-spread)
        .left(-spread)
        .right(-spread)
        .bottom(-spread)
        .rounded(px(radius) + spread)
        .border(spread)
        .border_color(effect.color)
}
