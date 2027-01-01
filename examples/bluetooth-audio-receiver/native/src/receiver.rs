use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Issue {
    Unsupported,
    NoAdapter,
    RadioOff,
    ScanFailed,
    ScanTimeout,
    DeviceUnavailable,
    Denied,
    Timeout,
    OpenFailed,
    Disconnected,
}

#[derive(Clone, Serialize)]
struct Device {
    id: String,
    name: String,
    // Windows endpoint IDs can include Bluetooth addresses. Never send them to the worker.
    #[serde(skip)]
    endpoint: String,
}

struct Session<L> {
    id: String,
    device: Device,
    connected: bool,
    link: L,
}

pub struct Receiver<L> {
    generation: u64,
    revision: u64,
    next_device: u64,
    devices: Vec<Device>,
    session: Option<Session<L>>,
    issue: Option<Issue>,
}

impl<L> Receiver<L> {
    pub fn new(generation: u64) -> Self {
        Self {
            generation,
            revision: 0,
            next_device: 0,
            devices: Vec::new(),
            session: None,
            issue: None,
        }
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn active(&self) -> bool {
        self.session.is_some()
    }

    pub fn link_mut(&mut self) -> Option<&mut L> {
        self.session.as_mut().map(|s| &mut s.link)
    }

    pub fn listed(&self, endpoint: &str) -> bool {
        self.devices.iter().any(|d| d.endpoint == endpoint)
    }

    pub fn removed(&mut self, endpoint: &str) -> bool {
        let previous = self.devices.len();
        self.devices.retain(|d| d.endpoint != endpoint);
        if self
            .session
            .as_ref()
            .is_some_and(|s| s.device.endpoint == endpoint)
        {
            self.update(Err(Issue::Disconnected));
        } else if previous != self.devices.len() {
            self.revision += 1;
        } else {
            return false;
        }
        true
    }

    pub fn refresh(&mut self, result: Result<Vec<(String, String)>, Issue>) {
        self.revision += 1;
        let old = std::mem::take(&mut self.devices);
        let sources = match result {
            Ok(sources) => sources,
            Err(issue) => {
                // An enumeration failure is not proof that an existing stream stopped.
                self.issue = Some(issue);
                return;
            }
        };
        self.issue = None;
        for (endpoint, name) in sources {
            if endpoint.is_empty() || self.listed(&endpoint) {
                continue;
            }
            let id = old
                .iter()
                .chain(self.session.iter().map(|s| &s.device))
                .find(|d| d.endpoint == endpoint)
                .map(|d| d.id.clone())
                .unwrap_or_else(|| {
                    self.next_device += 1;
                    format!("{}:{}", self.generation, self.next_device)
                });
            let name = name.trim();
            let name = if name.is_empty() {
                "未命名设备"
            } else {
                name
            };
            self.devices.push(Device {
                id,
                name: name.into(),
                endpoint,
            });
        }
        self.devices
            .sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
    }

    pub fn connect(
        &mut self,
        id: &str,
        open: impl FnOnce(&str) -> Result<L, Issue>,
    ) -> Result<(), &'static str> {
        if self.active() {
            return Err("RECEIVER_BUSY");
        }
        let device = self
            .devices
            .iter()
            .find(|d| d.id == id)
            .ok_or("RECEIVER_DEVICE_STALE")?;
        self.revision += 1;
        self.issue = None;
        match open(&device.endpoint) {
            Ok(link) => {
                self.session = Some(Session {
                    id: format!("{}:{}", self.generation, self.revision),
                    device: device.clone(),
                    connected: false,
                    link,
                })
            }
            Err(issue) => self.issue = Some(issue),
        }
        Ok(())
    }

    pub fn disconnect(&mut self, session_id: &str) -> Result<(), &'static str> {
        if self.session.as_ref().is_none_or(|s| s.id != session_id) {
            return Err("RECEIVER_SESSION_STALE");
        }
        self.session = None;
        self.issue = None;
        self.revision += 1;
        Ok(())
    }

    pub fn update(&mut self, result: Result<(), Issue>) {
        let Some(session) = self.session.as_mut() else {
            return;
        };
        self.revision += 1;
        match result {
            Ok(()) => session.connected = true,
            Err(issue) => {
                self.session = None;
                self.issue = Some(issue);
            }
        }
    }

    pub fn snapshot(&self) -> Value {
        json!({
            "generation": self.generation,
            "revision": self.revision,
            "devices": self.devices,
            "active": self.session.as_ref().map(|s| json!({
                "sessionId": s.id,
                "device": s.device,
                "connected": s.connected,
            })),
            "issue": self.issue,
        })
    }
}

#[cfg(test)]
mod tests;
