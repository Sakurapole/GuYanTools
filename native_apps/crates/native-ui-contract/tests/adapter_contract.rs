use guyantools_native_ui_contract::adapter::{
    compare_fixture_result, FixtureResult, FixtureResultMismatch,
};
use serde_json::json;

#[test]
fn fixture_result_reports_semantic_mismatches() {
    let expected = FixtureResult::new(
        "button",
        "default",
        vec!["gt-click"],
        vec!["tab stop"],
        vec!["button role"],
        json!({"disabled": false}),
    );
    let actual = FixtureResult::new(
        "button",
        "default",
        vec![],
        vec![],
        vec![],
        json!({"disabled": false}),
    );
    assert_eq!(
        compare_fixture_result(&expected, &actual),
        Err(vec![
            FixtureResultMismatch::Events,
            FixtureResultMismatch::Focus,
            FixtureResultMismatch::Accessibility
        ])
    );
}
