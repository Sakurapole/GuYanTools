#![cfg_attr(windows, windows_subsystem = "windows")]

mod player;

use guyantools_app_sdk::{desktop::CardContext, AppEvent, GuyanApp, WindowAction};
use player::Playback;
use serde_json::{json, Value};

fn handle(
    id: &str,
    payload: Value,
    control: impl FnOnce(Playback) -> Result<(), &'static str>,
) -> Value {
    let action = serde_json::from_value::<CardContext>(payload)
        .ok()
        .filter(|c| {
            id == "control"
                && c.trigger == "action"
                && c.instance.render == "card"
                && c.instance.widget_id == "controls"
                && c.instance.active
        })
        .and_then(|c| Playback::parse(c.action.as_deref()?));
    let Some(action) = action else {
        return json!({"message":"无效的组件操作"});
    };
    json!({"message": control(action).err().unwrap_or_else(||action.label())})
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let app = GuyanApp::connect()?;
    loop {
        while let Some(event) = app.try_recv() {
            if matches!(
                event,
                AppEvent::Disconnected | AppEvent::Window(WindowAction::Close)
            ) {
                return Ok(());
            }
        }
        if let Some(request) = app.try_recv_request() {
            let answer = handle(&request.id, request.payload.clone(), player::control);
            request.respond(answer);
        } else {
            std::thread::sleep(std::time::Duration::from_millis(40));
        }
    }
}

#[test]
fn command_only_runs_on_explicit_owned_card_actions() {
    let sample = json!({"trigger":"action","action":"wallpaper-next","widgetId":"controls","instanceId":"card-sample",
        "title":"动态壁纸","render":"card","active":true,"visible":true,"folded":false,"locked":false,"clickThrough":false,
        "bounds":{"x":0,"y":0,"width":340,"height":192}});
    assert_eq!(
        handle("control", sample.clone(), |action| {
            assert_eq!(action, Playback::Next);
            Ok(())
        })["message"],
        Playback::Next.label()
    );
    for (field, value) in [
        ("trigger", json!("load")),
        ("widgetId", json!("other")),
        ("action", json!("file")),
        ("active", json!(false)),
    ] {
        let mut bad = sample.clone();
        bad[field] = value;
        handle("control", bad, |_| panic!("unexpected command"));
    }
    handle("open", sample, |_| panic!("unexpected command"));
}
