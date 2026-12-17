use crate::adapter::{FixtureResult, NativeKitAdapter};
use crate::{FixtureAction, FixtureInitialState};

// Executes only this framework adapter's own behavior scenario; it does not compare with another kit.
pub fn execute_actions<A: NativeKitAdapter>(
    adapter: &mut A,
    initial: &FixtureInitialState,
    actions: &[FixtureAction],
) -> Result<FixtureResult, String>
where
    A::Error: std::fmt::Display,
{
    adapter.mount(initial).map_err(|error| error.to_string())?;
    for action in actions {
        adapter
            .apply_action(action)
            .map_err(|error| error.to_string())?;
    }
    let mut result = adapter
        .snapshot_semantics()
        .map_err(|error| error.to_string())?;
    result.accessibility = adapter
        .snapshot_accessibility()
        .map_err(|error| error.to_string())?;
    result.screenshot = adapter
        .capture_screenshot()
        .map_err(|error| error.to_string())?;
    Ok(result)
}
