//! Minimal, side-effect-free shared-card data provider. Run through the plugin
//! host, which supplies the authenticated transport and the instance identity.
#![cfg_attr(windows, windows_subsystem = "windows")]

use guyantools_app_sdk::{desktop::CardContext, AppEvent, GuyanApp, WindowAction};
use serde_json::{json, Value};
use std::time::Duration;

fn inspect(app: &GuyanApp, payload: Value) -> Option<Value> {
    let context: CardContext = serde_json::from_value(payload).ok()?;
    let instance = app.desktop().get(&context.instance.instance_id).ok()?;
    if !instance.active
        || instance.widget_id != "inspect"
        || context.action.as_deref() != Some("read")
    {
        return None;
    }
    let own = app.desktop().list().ok()?;
    Some(json!({ "value": instance.title, "message": format!("{} 个实例", own.len()) }))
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
            let view = if request.id == "read" {
                inspect(&app, request.payload.clone())
            } else {
                None
            };
            request.respond(view.unwrap_or_else(|| json!({"message":"组件已关闭"})));
        } else {
            std::thread::sleep(Duration::from_millis(40));
        }
    }
}
