//! Line-delimited story transport for native preview windows. UI threads never block on stdin.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    io::{self, BufRead, Write},
    sync::mpsc::{self, Receiver, TryRecvError},
};

pub mod input;
mod interaction;
mod motion;
pub use motion::SwitchMotion;
#[cfg(test)]
mod tests;

#[derive(Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Implementation {
    #[default]
    Manual,
    Generated,
}

#[derive(Debug, Deserialize)]
struct Story {
    #[serde(default)]
    revision: u64,
    component: String,
    #[serde(default)]
    dark: bool,
    #[serde(default)]
    implementation: Implementation,
    props: Value,
}

pub struct Gallery {
    story: Story,
    receiver: Option<Receiver<Value>>,
    closed: bool,
    initial: bool,
}

impl Default for Gallery {
    fn default() -> Self {
        Self {
            story: Story {
                revision: 0,
                component: "button".into(),
                dark: false,
                implementation: Implementation::Manual,
                props: json!({"label":"Save changes","variant":"primary","size":"md"}),
            },
            receiver: None,
            closed: false,
            initial: true,
        }
    }
}

impl Gallery {
    pub fn new() -> Self {
        let mut gallery = Self::default();
        if std::env::args().any(|arg| arg == "--stdio") {
            let (tx, rx) = mpsc::sync_channel(32);
            gallery.receiver = Some(rx);
            std::thread::spawn(move || {
                for line in io::stdin().lock().lines().map_while(Result::ok) {
                    if let Ok(message) = serde_json::from_str(&line) {
                        if tx.send(message).is_err() {
                            break;
                        }
                    }
                }
            });
        }
        gallery
    }
    pub fn component(&self) -> &str {
        &self.story.component
    }
    pub fn props(&self) -> &Value {
        &self.story.props
    }
    pub fn is_dark(&self) -> bool {
        self.story.dark
    }
    pub fn generated(&self) -> bool {
        self.story.implementation == Implementation::Generated
    }
    pub fn closed(&self) -> bool {
        self.closed
    }

    /// For hosts and tests that already have a story in memory.
    pub fn set_story(&mut self, message: Value) -> bool {
        let Ok(story) = serde_json::from_value::<Story>(message) else {
            return false;
        };
        if !story.props.is_object()
            || story.component.is_empty()
            || story.revision < self.story.revision
            || (story.implementation == Implementation::Generated
                && !matches!(
                    story.component.as_str(),
                    "switch" | "radio" | "checkbox" | "button" | "icon-button" | "setting-row"
                ))
        {
            return false;
        }
        self.story = story;
        true
    }

    pub fn poll(&mut self) -> bool {
        let mut changed = std::mem::take(&mut self.initial);
        for _ in 0..32 {
            let Some(rx) = &self.receiver else { break };
            match rx.try_recv() {
                Ok(message) if message["type"] == "shutdown" => {
                    self.closed = true;
                    break;
                }
                Ok(message) if message["type"] == "action" => {
                    if let Some(name) = message["name"].as_str() {
                        self.dispatch(name, message["value"].clone());
                        changed = true;
                    }
                }
                Ok(message) => {
                    if self.set_story(message) {
                        changed = true;
                        self.send(json!({"type":"loaded"}));
                    }
                }
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => {
                    self.closed = true;
                    break;
                }
            }
        }
        changed
    }
    pub fn dispatch(&mut self, action: &str, value: Value) {
        if self.generated()
            && self.component() == "radio"
            && self.props()["checked"] == true
            && matches!(action, "activate" | "change" | "gt-change")
        {
            return;
        }
        for (event, detail) in
            interaction::apply(&self.story.component, &mut self.story.props, action, value)
        {
            self.send(json!({"type":"event", "name":event, "detail":detail,"props":self.props()}));
        }
    }
    fn send(&mut self, mut message: Value) {
        if self.receiver.is_none() {
            return;
        }
        message["component"] = json!(self.component());
        message["revision"] = self.story.revision.into();
        message["implementation"] = json!(self.story.implementation);
        let mut writer = io::stdout().lock();
        if writeln!(writer, "{message}")
            .and_then(|()| writer.flush())
            .is_err()
        {
            self.closed = true;
        }
    }
}
