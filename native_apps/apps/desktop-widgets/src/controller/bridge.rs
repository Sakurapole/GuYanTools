//! The host reuses its authenticated runtime pipe. Settings are evaluated on
//! this same controller, never by another layout writer or a second process.
use super::*;
use guyantools_app_sdk::CommandRequest;
use serde::Deserialize;
use serde_json::{json, Value};
use slint::Model;
use std::cell::Cell;

const ROUTE: &str = "desktop.control.v1";
const PAGE: usize = 96;

#[derive(Default)]
pub(super) struct PanelBridge {
    version: Cell<u32>,
    hidden: bool,
    blank_desktop: bool,
    waiter: Option<(u32, Instant, CommandRequest)>,
}

impl PanelBridge {
    pub(super) fn revision(&self) -> u32 {
        self.version.get()
    }
    pub(super) fn changed(&self) {
        self.version.set(self.version.get().wrapping_add(1));
    }

    pub(super) fn finish_wait(&mut self, now: Instant, force: bool) {
        if self
            .waiter
            .as_ref()
            .is_some_and(|(v, deadline, _)| force || *v != self.version.get() || now >= *deadline)
        {
            let (_, _, request) = self.waiter.take().unwrap();
            request.respond(json!({"revision":self.version.get()}));
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Action {
    key: String,
    #[serde(default)]
    card: Option<Id>,
    #[serde(default)]
    value: i32,
    #[serde(default)]
    text: String,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    rule: Option<Rule>,
    #[serde(default)]
    choices: BTreeMap<String, bool>,
    #[serde(default)]
    shortcuts: Option<[String; 2]>,
    #[serde(default)]
    confirmed: bool,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
enum Query {
    Read,
    Wait {
        revision: u32,
    },
    Cancel,
    Items {
        revision: u32,
        offset: usize,
        search: String,
    },
    Transfers {
        revision: u32,
        offset: usize,
    },
    Apply {
        revision: u32,
        action: Box<Action>,
    },
}

impl Controller {
    pub(super) fn serve_panel(&mut self, now: Instant) {
        // A maximum of four messages per tick protects pointer events. A pending
        // wait costs one integer comparison. No layout copies while idle.
        for _ in 0..4 {
            let Some(request) = self.app.try_recv_request() else {
                break;
            };
            #[cfg(windows)]
            if request.id == "desktop.web.v1" {
                let attached = request.payload["hwnd"]
                    .as_u64()
                    .is_some_and(crate::surface::anchor_web_card);
                let showing = self.showing && !self.hidden;
                request.respond(json!({"attached":attached,"showing":showing}));
                continue;
            }
            if request.id == "desktop.cards.v1" {
                let value = self
                    .card_query(&request.payload)
                    .unwrap_or_else(|error| json!({"error":error}));
                request.respond(value);
                continue;
            }
            if request.id != ROUTE {
                request.respond(json!({"error":"DESKTOP_UNKNOWN_COMMAND"}));
                continue;
            }
            let query = serde_json::from_value::<Query>(request.payload.clone());
            match query {
                Ok(Query::Wait { revision }) => {
                    self.bridge.finish_wait(now, true);
                    self.bridge.waiter = Some((revision, now + Duration::from_secs(5), request));
                }
                Ok(Query::Cancel) => {
                    self.bridge.finish_wait(now, true);
                    request.respond(json!({"revision":self.bridge.version.get()}));
                }
                Ok(q) => {
                    let result = self.query(q, now);
                    request.respond(result.unwrap_or_else(|error| {
                        json!({
                            "error":error, "revision":self.bridge.version.get()
                        })
                    }));
                }
                Err(_) => request.respond(json!({"error":"DESKTOP_INPUT_INVALID"})),
            }
        }
        self.bridge.finish_wait(now, false);
        // A native desktop component can be running without any Web windows.
        // Emit only on a change, retrying a full pipe on the next tick.
        let hidden = self.hidden || !self.showing;
        let blank = self.desktop_blanked();
        if self.host_connected
            && (hidden != self.bridge.hidden || blank != self.bridge.blank_desktop)
            && self
                .app
                .try_emit(
                    "runtime.desktop.visibility",
                    json!({"showing": !hidden, "blankDesktop": blank}),
                )
                .is_ok()
        {
            self.bridge.hidden = hidden;
            self.bridge.blank_desktop = blank;
        }
    }

    fn query(&mut self, query: Query, now: Instant) -> Result<Value, &'static str> {
        let revision = self.bridge.version.get();
        if matches!(query, Query::Read) {
            return Ok(self.panel_snapshot());
        }
        if !self.ready {
            return Err("DESKTOP_NOT_READY");
        }
        let expected = match &query {
            Query::Items { revision, .. }
            | Query::Transfers { revision, .. }
            | Query::Apply { revision, .. } => *revision,
            _ => return Err("DESKTOP_INPUT_INVALID"),
        };
        if expected != revision {
            return Err("DESKTOP_STALE");
        }
        match query {
            Query::Items { offset, search, .. } => {
                if search.len() > 512 {
                    return Err("DESKTOP_INPUT_INVALID");
                }
                let search = search.trim().to_lowercase();
                let mut rows = vec![];
                let mut total = 0usize;
                let classify = crate::organizer::Classifier::new(&self.layout);
                for item in &self.snapshot.desktop.entries {
                    if item.archived.is_some()
                        || (item.hidden && !self.layout.options.hidden)
                        || (!search.is_empty() && !item.name.to_lowercase().contains(&search))
                    {
                        continue;
                    }
                    if total >= offset && rows.len() < PAGE {
                        let key = item.assignment_key();
                        rows.push(json!({
                            "key":key, "name": item.name, "directory":item.directory, "shared":item.shared,
                            "target":classify.classify(item).target, "pin": self.layout.pins.get(key.as_ref())
                        }));
                    }
                    total += 1;
                }
                Ok(json!({"revision":revision,"rows":rows,"total":total}))
            }
            Query::Transfers { offset, .. } => {
                let model = self.panel.global::<Desk>().get_transfers();
                let total = model.row_count();
                let rows: Vec<_> = (offset..total).take(PAGE).filter_map(|i| {
                    let item = model.row_data(i)?;
                    Some(json!({"index":i, "name":item.name.as_str(), "destination":item.destination.as_str(),
                        "included":item.included,"skipped":item.skipped,"directory":item.directory}))
                }).collect();
                Ok(json!({"revision":revision,"rows":rows,"total":total}))
            }
            Query::Apply { action, .. } => {
                if self.drag.is_some() || self.busy {
                    return Err("DESKTOP_BUSY");
                }
                if self.read_only
                    && !matches!(
                        action.key.as_str(),
                        "open" | "show-desktop" | "refresh" | "desktop" | "toggle"
                    )
                {
                    return Err("DESKTOP_READ_ONLY");
                }
                self.panel_dispatch(*action, now)?;
                Ok(self.panel_snapshot())
            }
            _ => Err("DESKTOP_INPUT_INVALID"),
        }
    }

    fn panel_snapshot(&self) -> Value {
        let d = self.panel.global::<Desk>();
        let cards: Vec<_> = self
            .layout
            .cards
            .iter()
            .map(|card| {
                let group = self.groups.get(&card.id);
                let selected = selected(&self.screens, &card.pos.monitor);
                let fallback = card.kind.title();
                let bounds = self
                    .widgets
                    .get(&card.id)
                    .and_then(|w| w.fitted)
                    .unwrap_or_else(|| selected.fit(&card.pos, self.layout.options.adapt));
                json!({
                    "card": card, "typeName":self.cards.owner(card).map_or(fallback,|p| &p.widget.title),
                    "extension": self.cards.describe(card),
                    "count":group.map_or(0, |g|g.items.len()),
                    "error":group.map(|g|g.error.as_str()).unwrap_or(""),
                    "samples":group.into_iter().flat_map(|g|g.items.iter()).take(5)
                        .map(|(item,_)| &item.name).collect::<Vec<_>>(),
                    "stacked":self.layout.stack(card.id).is_some(),
                    "monitor":selected.id, "scale":selected.scale,
                    "bounds":{"x":bounds.x,"y":bounds.y,"width":bounds.w,"height":bounds.h},
                })
            })
            .collect();
        let history: Vec<_> = self
            .history
            .0
            .iter()
            .map(|b| {
                json!({
                    "id":b.id, "label":b.label, "daily":b.daily,
                    "cards":b.layout.cards.len(),"rules":b.layout.rules.len()
                })
            })
            .collect();
        let monitors: Vec<_> = self
            .screens
            .iter()
            .map(|s| {
                json!({
                    "id":s.id,"primary":s.primary,"scale":s.scale,"width":s.work.w,"height":s.work.h
                })
            })
            .collect();
        json!({
            "revision":self.bridge.version.get(), "ready":self.ready, "readOnly":self.read_only,
            "showing":self.showing && !self.hidden, "busy":self.busy, "pendingHistory":self.pending_history.is_some(),
            "external":d.get_external_desktop(), "status":d.get_status().as_str(),"warning":d.get_warning(),
            "selected":self.selected,"cards":cards,"monitors":monitors,"providers":self.cards.providers,
            "look":self.layout.look,"options":self.layout.options,"rules":self.layout.rules,
            "history":history,"pins":self.layout.pins.len(),
            "importPrompt":if self.pending_import.is_some() {d.get_confirm().to_string()}else{String::new()},
            "desktopCount":self.snapshot.desktop.entries.len(), "desktopError":self.snapshot.desktop.error,
            "transfer":{"step":d.get_step().as_str(), "checked": d.get_checked_count(),
                "total":d.get_transfers().row_count(),"report":d.get_report().as_str()}
        })
    }

    fn panel_dispatch(&mut self, a: Action, now: Instant) -> Result<(), &'static str> {
        let bad = "DESKTOP_INPUT_INVALID";
        let key = a.key.as_str();
        if a.text.len() > 6000
            || a.choices.len() > 512
            || (a.note.is_some() && key != "save-card")
            || (key == "save-card"
                && (!label(&a.text, 32)
                    || a.note.as_ref().is_some_and(|n| n.chars().count() > 1500)))
        {
            return Err(bad);
        }
        if matches!(
            key,
            "remove"
                | "reconnect-extension"
                | "dissolve-box"
                | "clear-pins"
                | "restore"
                | "apply-import"
                | "move"
                | "undo"
                | "finish"
                | "delete-backup"
                | "delete-rule"
                | "reset-theme"
        ) && !a.confirmed
        {
            return Err("DESKTOP_CONFIRM_REQUIRED");
        }
        let stale = "DESKTOP_STALE";
        let d = self.panel.global::<Desk>();
        // Do not replace the target of a native picker or confirmation while
        // its owner is deciding. Both windows share one staged import.
        if (self.assignment.is_some() && key != "open")
            || (!d.get_confirm().is_empty()
                && key != "open"
                && !(d.get_confirm_action() == "apply-import"
                    && matches!(key, "cancel-import" | "apply-import")))
        {
            return Err("DESKTOP_BUSY");
        }
        if matches!(key, "cancel-import" | "apply-import") && self.pending_import.is_none() {
            return Err(stale);
        }
        let mut value = a.value;
        let mut target = None;
        let mut individual = None;
        match key {
            "open" => return self.open().map_err(|_| "DESKTOP_WINDOW_FAILED"),
            "box-view" | "box-order" | "box-click-through" => {
                return self.box_presentation(a.card.ok_or(bad)?, key, value);
            }
            "add-extension" => {
                self.add_card(&a.text)?;
                return Ok(());
            }
            "extension-action" => return self.dispatch_card_action(a.card.ok_or(bad)?, &a.text),
            "reconnect-extension" => return self.reconnect_card(a.card.ok_or(bad)?),
            "position" => {
                let id = a.card.ok_or(bad)?;
                let card = self.layout.card(id).filter(|c| !c.locked).ok_or(stale)?;
                let display = self.screens.iter().find(|s| s.id == a.text).ok_or(stale)?;
                let occupied = self
                    .layout
                    .cards
                    .iter()
                    .filter(|c| {
                        c.id != id
                            && self.layout.shown(c)
                            && (c.kind != Kind::Plugin || self.cards.owner(c).is_some())
                    })
                    .map(|c| {
                        selected(&self.screens, &c.pos.monitor)
                            .fit(&c.pos, self.layout.options.adapt)
                    })
                    .collect::<Vec<_>>();
                let position = display.free(card.pos.clone(), &occupied);
                self.layout.set_position(id, position);
                self.fit_card_groups();
                self.update_faces(|candidate| candidate == id);
                self.save_later();
                self.notice("已将组件放到所选显示器", false);
                return Ok(());
            }
            "toggle" if self.hidden => {
                self.resume_desktop().map_err(|_| "DESKTOP_WINDOW_FAILED")?;
                self.set_showing(true, false);
                return Ok(());
            }
            "refresh" | "desktop" | "toggle" | "show-desktop" | "arrange" | "add-box"
            | "add-folder" | "presets" | "backup" | "clear-pins" | "import-layout"
            | "export-layout" | "import-rules" | "export-rules" | "apply-import"
            | "cancel-import" | "watch" | "desktop-menu" | "double-click" | "group-folders"
            | "collect" | "hidden" | "hover-expand" | "hover-tabs" | "navigate" | "animations"
            | "native-menu" | "snap" | "adapt" | "sort" | "daily" | "keep" => (),
            "restore" | "delete-backup" => {
                if !self.history.0.iter().any(|b| b.id == value) {
                    return Err(stale);
                }
            }
            "shortcuts" => {
                let [toggle, refresh] = a.shortcuts.ok_or(bad)?;
                d.set_toggle_key(toggle.into());
                d.set_scan_key(refresh.into());
            }
            "save-card" | "rename" | "save-note" | "visible" | "lock" | "fold"
            | "box-hover-expand" | "remap" | "remove" | "dissolve-box" | "detach-box"
            | "assign-items" => {
                let id = a.card.ok_or(bad)?;
                let card = self.layout.card(id).ok_or(stale)?;
                if (matches!(
                    key,
                    "assign-items" | "box-hover-expand" | "detach-box" | "dissolve-box"
                ) && card.kind != Kind::Desktop)
                    || ((key == "save-note" || a.note.is_some()) && !self.cards.editable(card))
                    || (key == "remap" && card.kind != Kind::Folder)
                    || (matches!(key, "remove" | "dissolve-box") && card.surface)
                {
                    return Err(bad);
                }
                if key == "assign-items" {
                    return self.assign_items(id, a.choices);
                }
                target = Some(id);
                if key == "remove" || key == "dissolve-box" {
                    value = id as i32;
                }
            }
            "rule-up" | "rule-down" | "rule-enabled" | "delete-rule" => {
                if self.layout.rules.get(value as usize).is_none() {
                    return Err(stale);
                }
            }
            "save-rule" => {
                if value != -1 && self.layout.rules.get(value as usize).is_none() {
                    return Err(stale);
                }
                let rule = a.rule.ok_or(bad)?;
                rule.check(&self.layout.cards)?;
                let index = self
                    .layout
                    .cards
                    .iter()
                    .filter(|c| c.kind == Kind::Desktop)
                    .position(|c| c.id == rule.target)
                    .ok_or(stale)?;
                d.set_rule_index(value);
                d.set_rule_title(rule.title.into());
                d.set_suffix(rule.suffix.into());
                d.set_pattern(rule.pattern.into());
                d.set_destination(index as i32);
            }
            "picture" | "reset-theme" | "color" | "custom-color" | "opacity" | "radius"
            | "shade" | "opaque" | "cover" | "clear-picture" | "icons" | "text-size" | "font"
            | "shadow" | "border" | "title" | "tabs-bottom" | "title-bottom" | "title-size"
            | "tab-size" | "blur" | "color-mode" | "material" => {
                if key == "custom-color" && parse_rgb(&a.text).is_none() {
                    return Err(bad);
                }
                target = a.card;
                individual = Some(target.is_some());
            }
            "preview" | "include" | "check-all" | "cancel-transfer" | "move" | "undo"
            | "finish" => {
                if (matches!(key, "move" | "include" | "check-all" | "cancel-transfer")
                    && self.moves.preview.is_none())
                    || (matches!(key, "undo" | "finish") && self.moves.journal.is_none())
                    || (key == "include" && self.moves.included.get(value as usize).is_none())
                    || (key == "move" && !self.moves.included.iter().any(|checked| *checked))
                {
                    return Err(stale);
                }
            }
            _ => return Err(bad),
        }
        if let Some(id) = target {
            if self.layout.card(id).is_none() {
                return Err(stale);
            }
            if self.selected != id {
                self.selected = id;
                self.form();
            }
        }
        if let Some(scope) = individual {
            self.individual = scope;
        }
        self.notice("", false);
        if key == "save-card" {
            // Apply title and note together. A second write could race the independent window.
            self.edit(key, value, &a.text, a.note.as_deref())
        } else {
            self.panel_action(key, value, &a.text, now)
        }
        .map_err(|_| "DESKTOP_WINDOW_FAILED")?;
        if matches!(key, "save-card" | "rename" | "save-note") {
            self.form();
        }
        Ok(())
    }

    fn assign_items(
        &mut self,
        id: Id,
        mut changes: BTreeMap<String, bool>,
    ) -> Result<(), &'static str> {
        let mut next = self.layout.clone();
        for item in &self.snapshot.desktop.entries {
            if item.archived.is_some() || (item.hidden && !next.options.hidden) {
                continue;
            }
            let key = item.assignment_key();
            if let Some(include) = changes.remove(key.as_ref()) {
                if include {
                    next.pins.insert(key.into_owned(), id);
                } else if next.pins.get(key.as_ref()) == Some(&id) {
                    next.pins.remove(key.as_ref());
                }
            }
        }
        if !changes.is_empty() {
            return Err("DESKTOP_STALE");
        }
        next.validate()?;
        self.layout = next;
        self.invalidate_move();
        self.rebuild().map_err(|_| "DESKTOP_WINDOW_FAILED")?;
        self.save_later();
        self.notice("已更新收纳归属，原文件位置不变", false);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> Controller {
        i_slint_backend_testing::init_no_event_loop();
        Controller::new(GuyanApp::preview(), true).unwrap()
    }

    fn apply(c: &mut Controller, a: Value) -> Result<Value, &'static str> {
        c.query(
            Query::Apply {
                revision: c.bridge.version.get(),
                action: serde_json::from_value(a).unwrap(),
            },
            Instant::now(),
        )
    }

    #[test]
    fn both_settings_sort_only_the_requested_box_and_keep_folder_and_desktop_independent() {
        use std::time::UNIX_EPOCH;
        let mut c = setup();
        let folder = c.layout.add(Kind::Folder).unwrap();
        let root = tempfile::tempdir().unwrap();
        c.layout.card_mut(folder).unwrap().folder = Some(root.path().to_owned());
        c.layout.rules = vec![
            Rule::new("B", "txt", 1),
            Rule::new("A", "md", 1),
            Rule::new("Apps", "lnk", 2),
        ];
        let make = |name: &str, bytes: u64, modified: u64| Item {
            name: name.into(),
            path: root.path().join(name),
            bytes: Some(bytes),
            modified: Some(UNIX_EPOCH + Duration::from_secs(modified)),
            directory: false,
            shared: false,
            hidden: false,
            linked: false,
            archived: None,
        };
        let docs = vec![make("a.txt", 2, 2), make("b.md", 1, 3), make("z.txt", 3, 1)];
        c.snapshot.desktop.entries = docs.clone();
        c.snapshot
            .desktop
            .entries
            .extend([make("A.lnk", 1, 1), make("B.lnk", 2, 2)]);
        c.snapshot.folders.insert(
            folder,
            Listing {
                entries: docs,
                ..Default::default()
            },
        );
        c.rebuild().unwrap();
        let pins = c.layout.pins.clone();
        let rules = c.layout.rules.clone();
        let positions: Vec<_> = c.layout.cards.iter().map(|row| row.pos.clone()).collect();
        let names = |c: &Controller, id| {
            c.groups[&id]
                .items
                .iter()
                .map(|(i, _)| i.name.clone())
                .collect::<Vec<_>>()
        };
        let by_name = ["a.txt", "b.md", "z.txt"];
        let by_type = ["b.md", "a.txt", "z.txt"];
        let by_size = ["z.txt", "a.txt", "b.md"];
        apply(&mut c, json!({"key":"box-order","card":folder,"value":5})).unwrap();
        apply(&mut c, json!({"key":"box-view","card":folder,"value":1})).unwrap();
        c.selected = 2;
        c.panel_action("box-order", 2, "", Instant::now()).unwrap();
        for (choice, expected) in [
            (1, by_name),
            (2, by_type),
            (3, by_type),
            (4, by_type),
            (5, by_size),
            (0, by_name),
        ] {
            apply(&mut c, json!({"key":"box-order","card":1,"value":choice})).unwrap();
            assert_eq!(names(&c, 1), expected);
            assert_eq!(names(&c, 2), ["B.lnk", "A.lnk"]);
            assert_eq!(names(&c, folder), by_size);
            assert!(c.layout.card(folder).unwrap().list_view);
        }
        c.panel_action("sort", 1, "", Instant::now()).unwrap();
        assert_eq!(names(&c, 1), by_type);
        assert_eq!(names(&c, folder), by_size);
        assert_eq!(c.layout.rules, rules);
        assert_eq!(c.layout.pins, pins);
        assert!(c
            .layout
            .cards
            .iter()
            .zip(positions)
            .all(|(row, pos)| row.pos == pos));
        assert_eq!(root.path().read_dir().unwrap().count(), 0);
    }

    #[test]
    fn custom_colors_and_pointer_settings_round_trip_both_panels_and_backups() {
        let mut c = setup();
        let mut legacy = serde_json::to_value(&c.layout).unwrap();
        for card in legacy["cards"].as_array_mut().unwrap() {
            card.as_object_mut().unwrap().remove("clickThrough");
        }
        let old: Layout = serde_json::from_value(legacy).unwrap();
        assert!(old.cards.iter().all(|c| !c.click_through));
        assert!(old.look.custom_color.is_none());
        assert!(parse_rgb("##ff00ff").is_none());
        for value in ["", "#1234", "fff00000", "fff#gg", "黄", "abc\nxyz"] {
            assert_eq!(
                apply(&mut c, json!({"key":"custom-color","text":value})).unwrap_err(),
                "DESKTOP_INPUT_INVALID"
            );
        }
        let result = apply(&mut c, json!({"key":"custom-color","text":" #EeF "})).unwrap();
        assert_eq!(result["look"]["customColor"], "#EEEEFF");
        let first = c.widgets[&1].ui.get_skin();
        assert!(!first.dark && first.custom_color);
        assert_eq!(first.background, view::color(0xeeeeff));
        let second = apply(
            &mut c,
            json!({"key":"custom-color","card":2,"text":"0a182a"}),
        )
        .unwrap();
        assert_eq!(second["cards"][1]["card"]["look"]["customColor"], "#0A182A");
        assert!(c.widgets[&2].ui.get_skin().dark);
        assert_eq!(c.widgets[&1].ui.get_skin().background, first.background);
        assert_eq!(c.widgets[&2].ui.get_skin().opacity, first.opacity);
        let snap = apply(
            &mut c,
            json!({"key":"box-click-through","card":2,"value":1}),
        )
        .unwrap();
        assert_eq!(snap["cards"][1]["card"]["clickThrough"], true);
        assert!(c.widgets[&2].ui.get_data().click_through);
        assert!(!c.widgets[&1].ui.get_data().click_through);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("boxes.json");
        std::fs::write(&path, crate::backup::export(&c.layout, false).unwrap()).unwrap();
        let mut restored = crate::backup::import(&path, &old, false).unwrap();
        assert_eq!(restored.look, c.layout.look);
        assert_eq!(
            restored.card(2).unwrap().look,
            c.layout.card(2).unwrap().look
        );
        assert!(restored.card(2).unwrap().click_through);
        restored.look.custom_color = Some("#12345678".into());
        assert!(restored.validate().is_err());
        c.panel_action("color", 1, "", Instant::now()).unwrap();
        assert!(!c.widgets[&2].ui.get_skin().custom_color);
        assert_eq!(c.layout.card(2).unwrap().look.as_ref().unwrap().palette, 1);
        apply(
            &mut c,
            json!({"key":"reset-theme","card":2,"confirmed":true}),
        )
        .unwrap();
        assert!(c.layout.card(2).unwrap().look.is_none());
        assert_eq!(c.widgets[&2].ui.get_skin().background, first.background);
        c.card_action(2, "toggle-input", 0, None).unwrap();
        assert!(!c.layout.card(2).unwrap().click_through);
    }

    #[test]
    fn display_commands_are_targeted_versioned_and_only_accept_file_boxes() {
        let mut c = setup();
        let before = c.layout.clone();
        let original = c.bridge.version.get();
        for invalid in [
            json!({"key":"box-click-through","card":3,"value":3}),
            json!({"key":"box-click-through","card":1,"value":2}),
            json!({"key":"box-order","card":3,"value":1}),
            json!({"key":"box-view","card":3,"value":1}),
            json!({"key":"box-view","card":1,"value":2}),
            json!({"key":"box-order","card":1,"value":6}),
            json!({"key":"box-order","card":1,"value":-1}),
            json!({"key":"box-view","value":0}),
        ] {
            assert_eq!(apply(&mut c, invalid).unwrap_err(), "DESKTOP_INPUT_INVALID");
        }
        assert_eq!(c.layout, before);
        assert_eq!(c.bridge.version.get(), original);
        let v = apply(&mut c, json!({"key":"box-view","card":1,"value":1})).unwrap();
        assert_eq!(v["cards"][0]["card"]["listView"], true);
        assert_eq!(v["cards"][1]["card"]["listView"], false);
        let order = json!({"key":"box-order","card":1,"value":5});
        let stale = Query::Apply {
            revision: original,
            action: serde_json::from_value(order.clone()).unwrap(),
        };
        assert_eq!(c.query(stale, Instant::now()).unwrap_err(), "DESKTOP_STALE");
        let v = apply(&mut c, order).unwrap();
        assert_eq!(v["cards"][0]["card"]["fileOrder"], "size");
        assert_eq!(c.layout.cards[1], before.cards[1]);
        assert_eq!(c.layout.rules, before.rules);
        assert_eq!(c.layout.pins, before.pins);
        assert_eq!(c.layout.cards[0].pos, before.cards[0].pos);
        c.read_only = true;
        assert_eq!(
            apply(&mut c, json!({"key":"box-order","card":1,"value":0})).unwrap_err(),
            "DESKTOP_READ_ONLY"
        );
    }

    #[test]
    fn title_and_note_commit_together_and_refuse_partial_or_stale_writes() {
        let mut c = setup();
        c.add_card("preview.example/sample").unwrap();
        let id = c.selected;
        let before = c.layout.clone();
        let v = c.bridge.version.get();
        let bad =
            json!({"key":"save-card","card":id,"text":"不能留下这个标题","note":"字".repeat(1501)});
        assert_eq!(apply(&mut c, bad).unwrap_err(), "DESKTOP_INPUT_INVALID");
        assert!(apply(
            &mut c,
            json!({"key":"save-card","card":1,"text":"盒子","note":"无效"})
        )
        .is_err());
        assert_eq!(c.layout, before);
        let change = json!({"key":"save-card","card":id,"text":"会议","note":"今天开会"});
        apply(&mut c, change).unwrap();
        let change = json!({"key":"save-card","card":id,"text":"旧标题","note":"旧内容"});
        assert_eq!(
            c.query(
                Query::Apply {
                    revision: v,
                    action: serde_json::from_value(change).unwrap()
                },
                Instant::now()
            )
            .unwrap_err(),
            "DESKTOP_STALE"
        );
        let card = c.layout.card(id).unwrap();
        assert_eq!(card.title, "会议");
        assert_eq!(card.note, "今天开会");
        assert_eq!(c.panel.global::<Desk>().get_note().as_str(), "今天开会");
    }

    #[test]
    fn panel_reuses_native_cards_and_refuses_stale_or_unconfirmed_edits() {
        let mut c = setup();
        let initial = c.panel_snapshot();
        if let Some(file) = std::env::var_os("GT_PANEL_FIXTURE") {
            let items = c
                .query(
                    Query::Items {
                        revision: c.bridge.version.get(),
                        offset: 0,
                        search: String::new(),
                    },
                    Instant::now(),
                )
                .unwrap();
            std::fs::write(
                file,
                serde_json::to_vec_pretty(&json!({"snapshot":initial,"items":items})).unwrap(),
            )
            .unwrap();
        }
        assert!(initial["ready"].as_bool().unwrap());
        let original = c.layout.clone();
        assert!(apply(&mut c, json!({"key":"remove","card":1})).is_err());
        assert!(apply(&mut c, json!({"key":"move","confirmed":true})).is_err());
        assert!(apply(&mut c, json!({"key":"open-path","text":"bad"})).is_err());
        assert_eq!(c.layout, original);
        let v = c.bridge.version.get();
        c.add_card("preview.example/sample").unwrap();
        assert_eq!(
            c.query(
                Query::Apply {
                    revision: v,
                    action: serde_json::from_value(json!({"key":"fold","card":2})).unwrap()
                },
                Instant::now()
            )
            .unwrap_err(),
            "DESKTOP_STALE"
        );
        let id = c.selected;
        let note = apply(&mut c, json!({"key":"save-note","card":id,"text":"hello"})).unwrap();
        assert_eq!(
            note["cards"].as_array().unwrap().last().unwrap()["card"]["note"],
            "hello"
        );
        assert_eq!(c.panel.global::<Desk>().get_note().as_str(), "hello");
        apply(&mut c, json!({"key":"opacity","card":id,"value":43})).unwrap();
        assert_eq!(
            c.layout.card(id).unwrap().look.as_ref().unwrap().opacity,
            43
        );
        assert_ne!(c.layout.look.opacity, 43);
        apply(
            &mut c,
            json!({"key":"reset-theme","card":id,"confirmed":true}),
        )
        .unwrap();
        assert!(c.layout.card(id).unwrap().look.is_none());
    }

    #[test]
    fn pages_and_assignments_keep_identities_and_dont_overwrite_unrelated_pins() {
        let mut c = setup();
        let items = c
            .query(
                Query::Items {
                    revision: c.bridge.version.get(),
                    offset: 0,
                    search: "笔记".into(),
                },
                Instant::now(),
            )
            .unwrap();
        assert_eq!(items["total"], 1);
        let key = items["rows"][0]["key"].as_str().unwrap().to_string();
        let assign = |id, checked| json!({"key":"assign-items","card":id,"choices":{ (key.clone()):checked }});
        apply(&mut c, assign(2, true)).unwrap();
        assert_eq!(c.layout.pins[&key], 2);
        apply(&mut c, assign(1, false)).unwrap();
        assert_eq!(c.layout.pins[&key], 2);
        let old = c.layout.clone();
        assert!(apply(
            &mut c,
            json!({"key":"assign-items","card":1,"choices":{"stale":true,(key.clone()):true}})
        )
        .is_err());
        assert_eq!(c.layout, old);
        let n = c.layout.rules.len();
        apply(&mut c,json!({"key":"save-rule","value":-1,"rule":{"title":"本地","pattern":"*","suffix":".jsx","target":1,"enabled":true}})).unwrap();
        assert_eq!(c.layout.rules.len(), n + 1);
        assert_eq!(c.layout.rules[n].target, 1);
    }

    #[test]
    fn a_legacy_command_cannot_bypass_plugin_registration() {
        let mut c = setup();
        for key in [
            "add-wallpaper",
            "wallpaper-next",
            "add-system",
            "add-note",
            "add-clock",
        ] {
            assert!(apply(&mut c, json!({"key":key})).is_err());
        }
        assert!(apply(&mut c, json!({"key":"add-extension","text":"missing/id"})).is_err());
    }
}
