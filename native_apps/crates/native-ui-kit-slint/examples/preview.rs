use guyantools_native_ui_contract::adapter::NativeKitAdapter;
use guyantools_native_ui_contract::FixtureInitialState;
use guyantools_native_ui_kit_slint::SlintKitAdapter;
use serde_json::json;

fn main() {
    let mut adapter = SlintKitAdapter::for_component("button");
    adapter
        .mount(&FixtureInitialState {
            state: "normal".into(),
            props: json!({ "label": "Windows software-rendered preview" }),
        })
        .expect("mount the Slint fixture");
    let output = adapter
        .capture_screenshot()
        .expect("render the Slint preview")
        .expect("the Slint renderer produced pixels");
    println!("Rendered Slint preview to {output}");
}
