fn main() {
    // The main window overrides ui-core's shared palette. Keep these values
    // in sync without loading stylesheets or a WebView at runtime.
    let sheet = include_str!("../../../desktop/src/windows/main/assets/theme.scss");
    for mode in ["light", "dark"] {
        let block = sheet
            .split_once(&format!(".{mode} {{"))
            .unwrap()
            .1
            .split('}')
            .next()
            .unwrap();
        let colors = block
            .lines()
            .filter_map(|line| {
                let (name, hex) = line.trim().strip_suffix(';')?.split_once(": #")?;
                if hex.len() != 6 || !hex.bytes().all(|c| c.is_ascii_hexdigit()) {
                    return None;
                }
                Some(format!("({name:?}, 0x{hex}),"))
            })
            .collect::<String>();
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        std::fs::write(out.join(format!("{mode}.rs")), format!("&[{colors}]")).unwrap();
    }
    let config = slint_build::CompilerConfiguration::new().with_style("fluent".into());
    slint_build::compile_with_config("ui/main.slint", config).expect("compile the lyric island");
}
