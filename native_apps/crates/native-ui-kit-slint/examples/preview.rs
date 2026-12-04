use slint::ComponentHandle;

fn main() {
    let window =
        guyantools_native_ui_kit_slint::KitPreview::new().expect("create Slint kit preview");
    guyantools_native_ui_kit_slint::apply_theme(&window, guyantools_ui_tokens::ThemeMode::Light);
    window.run().expect("run Slint kit preview");
}
