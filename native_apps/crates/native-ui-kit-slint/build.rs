#[cfg(feature = "desktop-appearance")]
// The main window overrides ui-core's palette. Resolve its literal tokens once
// at build time so the native process never needs to load CSS or a WebView.
fn desktop_colors() {
    let sheet = include_str!("../../../desktop/src/windows/main/assets/theme.scss");
    let modes = [".light {", ".dark {"].map(|selector| {
        sheet
            .split_once(selector)
            .expect("main theme selector")
            .1
            .split_once('}')
            .expect("main theme block")
            .0
    });
    let mut code = String::new();
    for (key, css) in [
        ("PAGE", "--theme-surface-page"),
        ("SURFACE", "--theme-surface"),
        ("MUTED", "--theme-surface-muted"),
        ("INK", "--theme-ink"),
        ("SECONDARY_INK", "--theme-ink-secondary"),
        ("ACCENT", "--gt-color-primary"),
        ("ACTION", "--theme-action-bg"),
        ("ACTION_HOVER", "--theme-action-hover"),
        ("ACTION_INK", "--theme-action-text"),
        ("SECONDARY", "--ui-button-secondary-bg"),
        ("SECONDARY_HOVER", "--ui-button-secondary-hover-bg"),
        ("DANGER", "--ui-button-danger-text"),
    ] {
        let colors = modes.map(|block| {
            let hex = block
                .lines()
                .find_map(|line| {
                    let (name, value) = line.trim().strip_suffix(';')?.split_once(':')?;
                    if name.trim() != css {
                        return None;
                    }
                    value.trim().strip_prefix('#').filter(|rgb| rgb.len() == 6)
                })
                .unwrap_or_else(|| panic!("missing #RRGGBB main theme token {css}"));
            u32::from_str_radix(hex, 16).expect("main theme RGB")
        });
        code.push_str(&format!("pub const {key}: [u32; 2] = {colors:?};\n"));
    }
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    std::fs::write(out.join("desktop_colors.rs"), code).unwrap();
}

fn main() {
    #[cfg(feature = "desktop-appearance")]
    desktop_colors();
    slint_build::compile("ui/fixtures.slint").expect("compile Slint components");
}
