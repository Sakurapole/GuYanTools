use crate::{GalleryWindow, TreeItem, UiTheme};
use guyantools_native_ui_contract::gallery::tree::{self, Ink, Kind};
use serde_json::Value;
use slint::{Color, Global, ModelRc, VecModel};

/// Render one shared layout-tree scene into the Slint-only transport model.
///
/// The tree owns all component geometry. Slint only paints the flattened
/// items and supplies native button hit targets.
pub(crate) fn render(window: &GalleryWindow, kind: &str, props: &Value) {
    if !tree::supports(kind) {
        clear(window);
        return;
    }

    let viewport_width = window.get_viewport_width();
    let available = available_width(viewport_width);
    let scene = tree::scene(kind, props, available, |text, font| {
        window.invoke_measure_text(
            text.into(),
            font.family.into(),
            font.size,
            i32::from(font.weight),
        )
    });

    let Some(scene) = scene else {
        clear(window);
        return;
    };

    let theme = UiTheme::get(window);
    let items = scene
        .items
        .into_iter()
        .map(|item| item_to_slint(item.kind, item.x, item.y, item.width, item.height, &theme))
        .collect::<Vec<_>>();

    window.set_tree_items(ModelRc::new(VecModel::from(items)));
    window.set_tree_width(scene.width);
    window.set_tree_height(scene.height);
    window.set_tree_visible(true);
}

fn clear(window: &GalleryWindow) {
    window.set_tree_items(ModelRc::new(VecModel::from(Vec::<TreeItem>::new())));
    window.set_tree_width(0.0);
    window.set_tree_height(0.0);
    window.set_tree_visible(false);
}

fn ink(theme: &UiTheme, value: Ink) -> Color {
    match value {
        Ink::None => Color::default(),
        Ink::Surface => theme.get_surface(),
        Ink::MutedSurface => theme.get_surface_muted(),
        Ink::Text => theme.get_text(),
        Ink::Muted => theme.get_text_muted(),
        Ink::Border => theme.get_border(),
    }
}

fn item_to_slint(kind: Kind, x: f32, y: f32, width: f32, height: f32, theme: &UiTheme) -> TreeItem {
    let empty = || TreeItem {
        x,
        y,
        width,
        height,
        kind: String::new().into(),
        text: String::new().into(),
        label: String::new().into(),
        index: String::new().into(),
        disabled: false,
        fill: Color::default(),
        ink: Color::default(),
        border: 0.0,
        radius: 0.0,
        shadow: 0,
        font_family: String::new().into(),
        font_size: 0.0,
        font_weight: 400,
    };

    match kind {
        Kind::Text { text, font } => {
            let mut item = empty();
            item.kind = "text".into();
            item.text = text.into();
            item.ink = ink(theme, font.ink);
            item.font_family = font.family.into();
            item.font_size = font.size;
            item.font_weight = i32::from(font.weight);
            item
        }
        Kind::Button {
            label,
            disabled,
            index,
        } => {
            let mut item = empty();
            item.kind = "button".into();
            item.label = label.into();
            item.index = index.to_string().into();
            item.disabled = disabled;
            item
        }
        Kind::Box {
            fill,
            border,
            radius,
            shadow,
        } => {
            let mut item = empty();
            item.kind = "box".into();
            item.fill = ink(theme, fill);
            item.border = border;
            item.radius = radius;
            item.shadow = i32::from(shadow);
            item
        }
        Kind::Rule => {
            let mut item = empty();
            item.kind = "rule".into();
            item
        }
    }
}

fn available_width(viewport_width: f32) -> f32 {
    (viewport_width - 48.0).clamp(0.0, 440.0)
}

#[cfg(test)]
mod tests {
    use super::available_width;

    #[test]
    fn available_width_keeps_gallery_padding_and_cap() {
        assert_eq!(available_width(0.0), 0.0);
        assert_eq!(available_width(48.0), 0.0);
        assert_eq!(available_width(640.0), 440.0);
        assert_eq!(available_width(1000.0), 440.0);
    }
}
