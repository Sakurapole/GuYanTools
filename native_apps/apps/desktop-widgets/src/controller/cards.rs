//! Generic shared desktop cards. Only the authenticated host supplies providers.
//! Saved layouts hold instance data, never executable paths, actions or render trees.
use super::*;
use guyantools_app_sdk::desktop::CardView;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Provider {
    key: String,
    plugin_name: String,
    installed_at: String,
    pub(super) widget: Contribution,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Contribution {
    id: String,
    pub(super) title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    click_through: bool,
    size: Option<Size>,
    min_size: Option<Size>,
    max_size: Option<Size>,
    card: Definition,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Size {
    col_span: i32,
    row_span: i32,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Definition {
    initial: Option<CardView>,
    #[serde(default)]
    text_label: String,
    #[serde(default)]
    actions: Vec<Action>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Action {
    id: String,
    label: String,
}

impl Size {
    fn dimensions(self) -> (i32, i32) {
        (
            (self.col_span.clamp(1, 12) * 84).max(264),
            (self.row_span.clamp(1, 12) * 78 + 38).max(164),
        )
    }
}
impl Contribution {
    pub(super) fn limits(&self) -> (i32, i32, i32, i32) {
        let (w, h) = self.min_size.map_or((264, 164), Size::dimensions);
        let (max_w, max_h) = self.max_size.map_or((1600, 1200), Size::dimensions);
        (w, h, max_w.max(w), max_h.max(h))
    }
}

#[derive(Default)]
pub(super) struct Catalog {
    epoch: String,
    workspace: String,
    pub(super) providers: Vec<Provider>,
    views: BTreeMap<String, (CardView, bool)>,
    next: u64,
    sequence: u64,
    announced: Option<u32>,
    previous: Value,
}
impl Catalog {
    pub(super) fn preview() -> Self {
        Self {
            epoch: "preview".into(),
            workspace: "offline".into(),
            providers: vec![serde_json::from_value(json!({
                "key":"preview.example/sample","pluginName":"独立预览","installedAt":"offline",
                "widget":{"id":"sample","title":"示例卡片","card":{"textLabel":"示例内容",
                  "initial":{"value":"预览","message":"此处显示已启用插件的内容"}}}
            }))
            .unwrap()],
            ..Default::default()
        }
    }

    pub(super) fn reset_views(&mut self) {
        self.views.clear();
        self.previous = Value::Null;
        self.announced = None;
    }
    pub(super) fn key(&self, index: i32) -> Option<String> {
        self.providers.get(index as usize).map(|p| p.key.clone())
    }
    fn provider(&self, key: &str) -> Option<&Provider> {
        self.providers.iter().find(|provider| provider.key == key)
    }
    pub(super) fn owner(&self, card: &Card) -> Option<&Provider> {
        let binding = card.plugin.as_ref()?;
        if binding.workspace != self.workspace || binding.instance_id.is_empty() {
            return None;
        }
        self.provider(&binding.key)
            .filter(|p| p.installed_at == binding.installed_at)
    }
    pub(super) fn editable(&self, card: &Card) -> bool {
        self.owner(card)
            .is_some_and(|p| !p.widget.card.text_label.is_empty())
    }
    fn replacement(&self, card: &Card) -> Option<&Provider> {
        let binding = card.plugin.as_ref()?;
        if binding.workspace != self.workspace || binding.instance_id.is_empty() {
            return None;
        }
        self.provider(&binding.key)
            .filter(|p| p.installed_at != binding.installed_at)
    }
    fn data(&self, card: &Card) -> (CardView, bool) {
        let Some(provider) = self.owner(card) else {
            return (
                CardView {
                    message: "插件未安装、已停用或授权已变更".into(),
                    ..Default::default()
                },
                false,
            );
        };
        self.views
            .get(&card.plugin.as_ref().unwrap().instance_id)
            .cloned()
            .unwrap_or_else(|| {
                (
                    provider.widget.card.initial.clone().unwrap_or_default(),
                    false,
                )
            })
    }
    pub(super) fn action(&self, card: &Card, index: i32) -> Option<String> {
        self.owner(card)?
            .widget
            .card
            .actions
            .get(index as usize)
            .map(|a| a.id.clone())
    }
    pub(super) fn describe(&self, card: &Card) -> Value {
        if card.kind != Kind::Plugin {
            return Value::Null;
        }
        let (view, busy) = self.data(card);
        json!({"available":self.owner(card).is_some(),"view":view,"busy":busy,
          "reconnect":self.replacement(card).map(|p|p.plugin_name.as_str())})
    }
    pub(super) fn content(&self, card: &Card) -> crate::CardContent {
        if card.kind != Kind::Plugin {
            return Default::default();
        }
        let (view, busy) = self.data(card);
        let provider = self.owner(card);
        let definition = provider.map(|p| &p.widget.card);
        crate::CardContent {
            available: provider.is_some(),
            busy,
            source: provider
                .map_or("插件不可用", |p| p.plugin_name.as_str())
                .into(),
            reconnect: self
                .replacement(card)
                .map_or("", |p| p.plugin_name.as_str())
                .into(),
            text_label: definition.map_or("", |d| d.text_label.as_str()).into(),
            value: view.value.into(),
            message: view.message.into(),
            body: view.body.into(),
            progress: view.progress.map_or(-1, i32::from),
            rows: view::model(view.rows.into_iter().map(|r| crate::ContentRow {
                label: r.label.into(),
                value: r.value.into(),
                progress: r.progress.map_or(-1, i32::from),
            })),
            actions: view::model(definition.into_iter().flat_map(|d| {
                d.actions
                    .iter()
                    .map(|a| SharedString::from(a.label.as_str()))
            })),
        }
    }
    fn issue(&mut self) -> String {
        self.next += 1;
        format!("card-{}-{}", self.epoch, self.next)
    }
}

impl Controller {
    pub(super) fn bind_cards(&mut self) -> bool {
        let mut changed = false;
        for c in &mut self.layout.cards {
            let Some(binding) = &mut c.plugin else {
                continue;
            };
            if !binding.workspace.is_empty()
                || !binding.installed_at.is_empty()
                || !binding.instance_id.is_empty()
            {
                continue;
            }
            let Some(provider) = self.cards.provider(&binding.key) else {
                continue;
            };
            binding.installed_at = provider.installed_at.clone();
            binding.workspace = self.cards.workspace.clone();
            binding.instance_id = self.cards.issue();
            changed = true;
        }
        self.panel.global::<Desk>().set_provider_names(view::model(
            self.cards
                .providers
                .iter()
                .map(|p| SharedString::from(p.widget.title.as_str())),
        ));
        changed
    }

    pub(super) fn add_card(&mut self, key: &str) -> Result<Id, &'static str> {
        let provider = self
            .cards
            .provider(key)
            .cloned()
            .ok_or("DESKTOP_PROVIDER_UNAVAILABLE")?;
        if !self.ready || self.read_only || self.busy || self.drag.is_some() {
            return Err("DESKTOP_BUSY");
        }
        let mut next = self.layout.clone();
        let id = next.add(Kind::Plugin)?;
        let card = next.card_mut(id).unwrap();
        card.title = provider.widget.title.clone();
        card.click_through = provider.widget.click_through;
        let size = provider
            .widget
            .size
            .unwrap_or(Size {
                col_span: 4,
                row_span: 2,
            })
            .dimensions();
        let (min_w, min_h, max_w, max_h) = provider.widget.limits();
        card.pos.width = size.0.clamp(min_w, max_w);
        card.pos.height = size.1.clamp(min_h, max_h);
        card.plugin = Some(Binding {
            key: key.into(),
            workspace: self.cards.workspace.clone(),
            installed_at: provider.installed_at,
            instance_id: self.cards.issue(),
        });
        next.validate()?;
        self.selected = id;
        self.layout = next;
        self.arrange(false);
        self.set_showing(true, false);
        self.rebuild().map_err(|_| "DESKTOP_WINDOW_FAILED")?;
        self.form();
        self.save_later();
        self.notice("已添加插件组件", false);
        Ok(id)
    }

    /// Only the two trusted settings surfaces can confirm a new installation.
    /// A plugin cannot claim a previous installation's text via its instance API.
    pub(super) fn reconnect_card(&mut self, id: Id) -> Result<(), &'static str> {
        if !self.ready || self.read_only || self.busy || self.drag.is_some() {
            return Err("DESKTOP_BUSY");
        }
        let card = self.layout.card(id).ok_or("DESKTOP_STALE")?;
        let provider = self
            .cards
            .replacement(card)
            .ok_or("DESKTOP_PROVIDER_UNAVAILABLE")?;
        let mut next = self.layout.clone();
        let binding = next
            .card_mut(id)
            .and_then(|card| card.plugin.as_mut())
            .ok_or("DESKTOP_STALE")?;
        binding.installed_at = provider.installed_at.clone();
        binding.instance_id = self.cards.issue();
        next.validate()?;
        self.layout = next;
        self.selected = id;
        self.sync_faces();
        self.form();
        self.save_later();
        self.notice("已重新连接组件", false);
        Ok(())
    }

    fn instances(&self) -> Value {
        let rows=self.layout.cards.iter().filter_map(|card|{
            let owner=self.cards.owner(card)?;
            let b=card.plugin.as_ref()?;
            let look=card.look.as_ref().unwrap_or(&self.layout.look);
            let screen=selected(&self.screens,&card.pos.monitor);
            let rect=self.widgets.get(&card.id).and_then(|w|w.fitted)
                .unwrap_or_else(||screen.fit(&card.pos,self.layout.options.adapt));
            let mut instance=json!({
                "widgetId":owner.widget.id,"instanceId":b.instance_id,"render":"card",
                "title":card.title,"visible":card.visible,"locked":card.locked,"folded":card.folded,
                "active":self.showing&&!self.hidden&&card.visible&&!card.folded,
                "clickThrough":card.click_through,
                "appearance":{"customColor":look.custom_color,"opacity":look.opacity,"radius":look.radius,"border":look.border},
                "bounds":{"x":screen.logical(rect.x-screen.work.x),"y":screen.logical(rect.y-screen.work.y),
                    "width":screen.logical(rect.w),"height":screen.logical(rect.h)}
            });
            if self.cards.editable(card){instance["text"]=json!(card.note);}
            Some(json!({"key":b.key,"installedAt":b.installed_at,"instance":instance}))
        }).collect::<Vec<_>>();
        Value::Array(rows)
    }

    fn report(&mut self, rows: Value) -> Value {
        // A changed/hidden instance cancels its pending command in the host.
        // Do not leave its buttons disabled while waiting for an obsolete reply.
        let mut reset = Vec::new();
        self.cards.views.retain(|instance, (_, busy)| {
            let Some(row) = rows.as_array().and_then(|rows| {
                rows.iter()
                    .find(|r| r["instance"]["instanceId"].as_str() == Some(instance.as_str()))
            }) else {
                return false;
            };
            if *busy
                && !self
                    .cards
                    .previous
                    .as_array()
                    .is_some_and(|old| old.contains(row))
            {
                *busy = false;
                reset.push(instance.clone());
            }
            true
        });
        for instance in reset {
            if let Some(card) = self
                .layout
                .cards
                .iter()
                .find(|c| c.plugin.as_ref().is_some_and(|b| b.instance_id == instance))
            {
                self.refresh_content(card.id);
            }
        }
        self.cards.sequence += 1;
        self.cards.announced = Some(self.bridge.revision());
        self.cards.previous = rows.clone();
        json!({"seq":self.cards.sequence,"epoch":self.cards.epoch,"instances":rows})
    }
    pub(super) fn publish_card_changes(&mut self) {
        if self.preview
            || !self.ready
            || self.cards.epoch.is_empty()
            || self.drag.is_some()
            || self.cards.announced == Some(self.bridge.revision())
        {
            return;
        }
        self.cards.announced = Some(self.bridge.revision());
        let data = self.instances();
        if self.cards.previous == data {
            return;
        }
        let report = self.report(data);
        if self.app.try_emit("runtime.desktop.cards", report).is_err() {
            self.cards.announced = None;
            self.cards.previous = Value::Null;
        }
    }

    pub(super) fn dispatch_card_action(
        &mut self,
        id: Id,
        action: &str,
    ) -> Result<(), &'static str> {
        let card = self.layout.card(id).ok_or("DESKTOP_STALE")?;
        let owner = self
            .cards
            .owner(card)
            .ok_or("DESKTOP_PROVIDER_UNAVAILABLE")?;
        if self.preview
            || self.hidden
            || !self.showing
            || !card.visible
            || card.folded
            || self.read_only
            || !owner.widget.card.actions.iter().any(|a| a.id == action)
        {
            return Err("DESKTOP_INPUT_INVALID");
        }
        let instance = card.plugin.as_ref().unwrap().instance_id.clone();
        let (view, busy) = self.cards.data(card);
        if busy {
            return Err("DESKTOP_BUSY");
        }
        let mut report = self.report(self.instances());
        report["action"] = json!({"instanceId":instance,"id":action});
        if self.app.try_emit("runtime.desktop.cards", report).is_err() {
            self.cards.announced = None;
            self.cards.previous = Value::Null;
            return Err("DESKTOP_BUSY");
        }
        self.cards.views.insert(instance, (view, true));
        self.refresh_content(id);
        self.bridge.changed();
        Ok(())
    }

    fn refresh_content(&self, id: Id) {
        if let Some(card) = self.layout.card(id) {
            let content = self.cards.content(card);
            if let Some(widget) = self.widgets.get(&id) {
                widget.ui.set_content(content.clone());
            }
            if self.selected == id {
                self.panel.global::<Desk>().set_content(content);
            }
        }
    }

    pub(super) fn card_query(&mut self, q: &Value) -> Result<Value, &'static str> {
        let invalid = "DESKTOP_INPUT_INVALID";
        let stale = "DESKTOP_STALE";
        let op = q["op"].as_str().ok_or(invalid)?;
        let epoch = q["epoch"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 64)
            .ok_or(invalid)?;
        if op == "catalog" {
            let workspace = q["workspace"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 512)
                .ok_or(invalid)?;
            let providers: Vec<Provider> =
                serde_json::from_value(q["providers"].clone()).map_err(|_| invalid)?;
            let mut keys = HashSet::new();
            if providers.iter().any(|p| {
                !keys.insert(&p.key)
                    || !label(&p.key, 320)
                    || !label(&p.widget.title, 32)
                    || p.installed_at.is_empty()
                    || p.widget.card.actions.len() > 3
            }) {
                return Err(invalid);
            }
            let mut next = Catalog {
                epoch: epoch.into(),
                workspace: workspace.into(),
                providers,
                ..Default::default()
            };
            if let Some(keep) = q["preserve"].as_array() {
                for card in &self.layout.cards {
                    if next.owner(card).is_none() || self.cards.owner(card).is_none() {
                        continue;
                    }
                    let id = &card.plugin.as_ref().unwrap().instance_id;
                    if keep.iter().any(|value| value.as_str() == Some(id)) {
                        if let Some(view) = self.cards.views.remove(id) {
                            next.views.insert(id.clone(), view);
                        }
                    }
                }
            }
            self.cards = next;
            // Invalidate a pending confirmation if the target changes while it is open.
            let desk = self.panel.global::<Desk>();
            if desk.get_confirm_action() == "reconnect-extension" {
                desk.set_confirm("".into());
                desk.set_confirm_action("".into());
            }
            if !self.ready {
                return Ok(json!({"epoch":epoch}));
            }
            if self.bind_cards() {
                self.save_later();
            }
            self.sync_faces();
            for w in self.widgets.values_mut().filter(|w| !w.available) {
                w.hide().map_err(|_| "DESKTOP_WINDOW_FAILED")?;
            }
            return Ok(self.report(self.instances()));
        }
        if self.cards.epoch != epoch || !self.ready {
            return Err(stale);
        }
        if op == "pin" {
            let id = self.add_card(q["key"].as_str().ok_or(invalid)?)?;
            let mut result = self.report(self.instances());
            result["instanceId"] = json!(
                self.layout
                    .card(id)
                    .unwrap()
                    .plugin
                    .as_ref()
                    .unwrap()
                    .instance_id
            );
            return Ok(result);
        }
        let instance = q["instanceId"].as_str().ok_or(invalid)?;
        let card = self
            .layout
            .cards
            .iter()
            .find(|c| c.plugin.as_ref().is_some_and(|b| b.instance_id == instance))
            .ok_or(stale)?;
        let provider = self.cards.owner(card).ok_or(stale)?;
        let id = card.id;
        if op == "render" {
            if !self.showing || self.hidden || !card.visible || card.folded {
                return Err(stale);
            }
            let view: CardView = serde_json::from_value(q["view"].clone()).map_err(|_| invalid)?;
            let busy = q["busy"].as_bool().ok_or(invalid)?;
            let previous = self.cards.views.insert(instance.into(), (view, busy));
            self.refresh_content(id);
            // Live samples change only the native view. Do not invalidate editor
            // drafts or wake Electron's settings subscriber on every tick.
            if busy || previous.is_some_and(|(_, was_busy)| was_busy) {
                self.bridge.changed();
            }
            return Ok(json!({"epoch":epoch}));
        }
        if self.busy
            || self.read_only
            || self.drag.is_some()
            || self.assignment.is_some()
            || !self.panel.global::<Desk>().get_confirm().is_empty()
        {
            return Err("DESKTOP_BUSY");
        }
        let mut next = self.layout.clone();
        match op {
            "unpin" => {
                next.remove(id)?;
                self.cards.views.remove(instance);
            }
            "update" => {
                let patch = q["patch"].as_object().ok_or(invalid)?;
                let c = next.card_mut(id).unwrap();
                for (name, value) in patch {
                    match name.as_str() {
                        "title" => c.title = value.as_str().ok_or(invalid)?.trim().into(),
                        "text" if self.cards.editable(card) => {
                            c.note = value.as_str().ok_or(invalid)?.into()
                        }
                        "visible" => c.visible = value.as_bool().ok_or(invalid)?,
                        "folded" => c.folded = value.as_bool().ok_or(invalid)?,
                        "locked" => c.locked = value.as_bool().ok_or(invalid)?,
                        "clickThrough" => c.click_through = value.as_bool().ok_or(invalid)?,
                        "bounds" if !card.locked => {
                            let screen = selected(&self.screens, &c.pos.monitor);
                            let bounds = value.as_object().ok_or(invalid)?;
                            let (min_w, min_h, max_w, max_h) = provider.widget.limits();
                            let mut r = screen.fit(&c.pos, self.layout.options.adapt);
                            for (field, n) in bounds {
                                let v = n
                                    .as_i64()
                                    .filter(|n| (0..=131072).contains(n))
                                    .ok_or(invalid)? as i32;
                                match field.as_str() {
                                    "x" => r.x = screen.work.x + screen.physical(v),
                                    "y" => r.y = screen.work.y + screen.physical(v),
                                    "width" => r.w = screen.physical(v.clamp(min_w, max_w)),
                                    "height" => r.h = screen.physical(v.clamp(min_h, max_h)),
                                    _ => return Err(invalid),
                                }
                            }
                            c.pos = screen.capture(r, false);
                        }
                        "appearance" => {
                            let look = c.look.get_or_insert_with(|| self.layout.look.clone());
                            for (field, v) in value.as_object().ok_or(invalid)? {
                                let number = || {
                                    v.as_i64()
                                        .and_then(|n| i32::try_from(n).ok())
                                        .ok_or(invalid)
                                };
                                match field.as_str() {
                                    "opacity" => look.opacity = number()?,
                                    "radius" => look.radius = number()?,
                                    "border" => look.border = v.as_bool().ok_or(invalid)?,
                                    "customColor" => {
                                        look.custom_color = if v.is_null() {
                                            None
                                        } else {
                                            Some(format!(
                                                "#{:06X}",
                                                parse_rgb(v.as_str().ok_or(invalid)?)
                                                    .ok_or(invalid)?
                                            ))
                                        }
                                    }
                                    _ => return Err(invalid),
                                }
                            }
                        }
                        _ => return Err(invalid),
                    }
                }
            }
            _ => return Err(invalid),
        }
        next.validate()?;
        self.layout = next;
        if self.layout.card(self.selected).is_none() {
            self.selected = self.layout.selection();
        }
        self.rebuild().map_err(|_| "DESKTOP_WINDOW_FAILED")?;
        if self.selected == id || op == "unpin" {
            self.form();
        }
        self.save_later();
        Ok(self.report(self.instances()))
    }
}
