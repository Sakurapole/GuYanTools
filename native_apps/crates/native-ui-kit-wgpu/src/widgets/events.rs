use super::*;
use winit::window::CursorIcon;
pub(super) fn drop_position(bounds: Rect, y: f32) -> &'static str {
    let offset = (y - bounds.y) / bounds.height;
    if offset < 0.28 {
        "before"
    } else if offset > 0.72 {
        "after"
    } else {
        "inside"
    }
}
impl ComponentView {
    pub fn context_menu(&mut self) -> Vec<Action> {
        #[cfg(windows)]
        if self.state.picker.take().is_some() {
            return vec![];
        }
        match self.state.target(self.state.at()).map(|t| &t.intent) {
            Some(Intent::Node(node, _)) => vec![action("contextmenu", node["id"].clone())],
            _ => vec![],
        }
    }
    pub fn cursor(&self) -> CursorIcon {
        #[cfg(windows)]
        if self.state.picker.is_some() {
            return CursorIcon::Crosshair;
        }
        match self.state.target(self.state.at()).map(|t| &t.intent) {
            Some(Intent::Edit | Intent::ColorEdit) => CursorIcon::Text,
            Some(Intent::Reorder(_)) => CursorIcon::Grab,
            Some(Intent::Resize(_)) => match text(&self.props, "resize", "vertical") {
                "horizontal" => CursorIcon::EwResize,
                "both" => CursorIcon::SeResize,
                _ => CursorIcon::NsResize,
            },
            Some(Intent::Slider) => CursorIcon::EwResize,
            Some(Intent::MenuPanel | Intent::MenuRow { disabled: true, .. }) | None => {
                CursorIcon::Default
            }
            Some(_) => CursorIcon::Pointer,
        }
    }
    pub fn tick(&mut self) -> Vec<Action> {
        let s = &mut self.state;
        if s.hold.is_some_and(|start| {
            start.elapsed().as_secs_f32() * 1000. >= num(&self.props, "holdMs", 900.)
        }) {
            s.hold = None;
            return vec![action("confirm", Value::Null)];
        }
        if self.kind == Tooltip
            && !open(&self.props)
            && s.hover_since.is_some_and(|i| {
                i.elapsed().as_secs_f32() * 1000. >= num(&self.props, "delay", 250.)
            })
        {
            s.hover_since = None;
            return vec![action("open", Value::Null)];
        }
        vec![]
    }
    pub fn pointer(&mut self, pos: Option<(f32, f32)>) -> Vec<Action> {
        let s = &mut self.state;
        let old = s.at();
        s.pointer = pos;
        let new = s.at();
        if self.kind == Menu && old != new && self.props["disabled"] != true {
            if let Some(Intent::MenuRow { depth, index, .. }) = s.target(new).map(|t| &t.intent) {
                // The shared state also uses disabled rows to collapse a previous sibling.
                return vec![action("menu-hover", json!([depth, index]))];
            }
        }
        if self.kind == Tooltip && old != new {
            s.hover_since = new.map(|_| Instant::now());
            if new.is_none() && open(&self.props) {
                return vec![action("close", Value::Null)];
            }
        }
        if new != s.pressed {
            s.hold = None
        }
        if new != s.pressed && s.dragging.is_none() && pos.is_some() {
            if let Some(Intent::Node(node, _)) = s.target(s.pressed).map(|t| &t.intent) {
                let node = node.clone();
                s.dragging = Some(node.clone());
                return vec![action("gt-dragstart", json!({"node":node}))];
            }
        }
        self.drag(true)
    }
    fn drag(&mut self, extend: bool) -> Vec<Action> {
        let s = &mut self.state;
        let Some((x, y)) = s.pointer else {
            return vec![];
        };
        let Some(target) = s.target(s.pressed) else {
            return vec![];
        };
        let r = target.bounds;
        match target.intent {
            Intent::Resize(_) => {
                if let (Some((mut area, start_x, start_y)), Some(viewport)) =
                    (s.resize_drag, s.input_area)
                {
                    let mode = text(&self.props, "resize", "vertical");
                    if mode != "vertical" {
                        area.width = (area.width + x - start_x)
                            .max(128.)
                            .min(viewport.right() - area.x - 16.);
                    }
                    if mode != "horizontal" {
                        area.height = (area.height + y - start_y)
                            .max(44.)
                            .min(viewport.bottom() - area.y - 16.);
                    }
                    s.resized = Some(area);
                }
            }
            Intent::Slider => {
                let min = num(&self.props, "min", 0.);
                let max = num(&self.props, "max", 100.);
                let n = min + (max - min) * ((x - r.x) / r.width).clamp(0., 1.);
                return vec![action("change", json!(n))];
            }
            Intent::Scroll(max) => {
                let pos = ((y - r.y) / r.height).clamp(0., 1.);
                return vec![action("scroll", json!({"scrollTop":pos*max}))];
            }
            Intent::Edit | Intent::ColorEdit => {
                if let Some((row, start, line)) = s
                    .edit_lines
                    .iter()
                    .min_by(|a, b| (a.0.cy() - y).abs().total_cmp(&(b.0.cy() - y).abs()))
                {
                    let mut dx = x - row.x;
                    let mut index = *start;
                    for ch in line.chars() {
                        let width = measure(&ch.to_string(), 14.);
                        if dx < width / 2. {
                            break;
                        }
                        dx -= width;
                        index += 1
                    }
                    s.edit.set_selection(TextSelection::new(
                        if extend {
                            s.edit.selection.anchor
                        } else {
                            index
                        },
                        index,
                    ));
                }
            }
            _ => {}
        }
        vec![]
    }
    pub fn wheel_at(&mut self, pos: (f32, f32), delta: f32) -> Vec<Action> {
        let hover = self.state.pointer.replace(pos);
        let events = self.wheel(delta);
        self.state.pointer = hover;
        events
    }
    pub fn wheel(&mut self, delta: f32) -> Vec<Action> {
        if self.props["disabled"] == true || !delta.is_finite() || delta == 0. {
            return vec![];
        }
        if self.kind == TransferBox {
            self.state.input_area = None;
            self.state.transfer.wheel(self.state.pointer, delta);
            return vec![];
        }
        let Some((x, y)) = self.state.pointer else {
            return vec![];
        };
        if !self.state.wheel_area.is_some_and(|r| r.contains(x, y)) {
            return vec![];
        }
        if self.kind == Scrollbar {
            if let Some(Intent::Scroll(max)) = self.state.targets.first().map(|t| &t.intent) {
                let top = (num(&self.props, "scrollTop", 0.) - delta).clamp(0., *max);
                if top != num(&self.props, "scrollTop", 0.) {
                    return vec![action("scroll", json!({"scrollTop":top}))];
                }
            }
        }
        let s = &mut self.state;
        if s.limit == 0 {
            return vec![];
        }
        s.wheel_remainder += delta;
        let steps = (s.wheel_remainder / 30.).trunc() as isize;
        s.wheel_remainder %= 30.;
        if steps == 0 {
            return vec![];
        }
        s.manual_scroll = true;
        let offset = if self.kind == StreamText {
            steps
        } else {
            steps.saturating_neg()
        };
        s.scroll = s.scroll.saturating_add_signed(offset).min(s.limit);
        s.input_area = None;
        vec![]
    }
    pub fn window_blur(&mut self) -> Vec<Action> {
        #[cfg(windows)]
        {
            self.state.picker = None;
        }
        let mut out = self.blur();
        self.state.pointer = None;
        self.state.hover_since = None;
        if self.kind == Menu {
            if menu::visible(&self.props) {
                out.push(action("close", json!("outside")))
            }
            return out;
        }
        if open(&self.props)
            && matches!(
                self.kind,
                Kind::Select
                    | SuggestInput
                    | FontPicker
                    | PopupSurface
                    | Tooltip
                    | RadialMenu
                    | DatePicker
                    | DateTimePicker
                    | TimePicker
            )
        {
            out.push(action("close", json!("outside")))
        }
        out
    }
    pub fn blur(&mut self) -> Vec<Action> {
        let s = &mut self.state;
        let mut out = vec![];
        if s.dirty && matches!(self.kind, Input | Textarea | Field) {
            out.push(action("change", json!(s.edit.value)))
        }
        s.dirty = false;
        s.edit.cancel_composition();
        if s.dragging.take().is_some() {
            out.push(action("gt-dragend", Value::Null))
        }
        s.pressed = None;
        s.resize_drag = None;
        s.hold = None;
        if s.focus.take().is_some() {
            out.push(action("blur", Value::Null))
        }
        out
    }
    /// Hit-test a button message without changing hover or synthesizing a drag.
    pub fn mouse_at(&mut self, position: (f32, f32), down: bool) -> Vec<Action> {
        let hover = self.state.pointer.replace(position);
        let result = self.mouse(down);
        self.state.pointer = hover;
        result
    }
    pub fn mouse(&mut self, down: bool) -> Vec<Action> {
        #[cfg(windows)]
        if down {
            if let Some(picker) = self.state.picker.take() {
                return picker.sample(self.state.pointer);
            }
        }
        let mut out = vec![];
        let at = self.state.at();
        if self.kind == Menu && down {
            if self.props["disabled"] == true {
                return out;
            }
            // Row focus belongs to the shared menu path, not the flat target list.
            self.state.pressed = at;
            if at.is_none() && menu::visible(&self.props) {
                out.push(action("close", json!("outside")));
            }
            return out;
        }
        if down {
            if at.is_none() && open(&self.props) && self.state.popup.is_some() {
                let inside = self
                    .state
                    .pointer
                    .is_some_and(|(x, y)| self.state.popup.is_some_and(|r| r.contains(x, y)));
                if inside {
                    return out;
                }
                let reason = if matches!(self.kind, Dialog | Drawer) {
                    "mask"
                } else {
                    "outside"
                };
                return vec![action("close", json!(reason))];
            }
            if let (Some(Intent::Resize(area)), Some((x, y))) =
                (self.state.target(at).map(|t| &t.intent), self.state.pointer)
            {
                self.state.resize_drag = Some((*area, x, y));
                self.state.pressed = at;
                return out;
            }
            if self.state.focus != at {
                out.extend(self.blur());
                self.state.focus = at;
                if at.is_some() {
                    out.push(action("focus", Value::Null))
                }
            }
            if at.is_none()
                && open(&self.props)
                && self
                    .state
                    .pointer
                    .is_some_and(|(x, y)| !self.state.popup.is_some_and(|r| r.contains(x, y)))
                && self.kind != Disclosure
            {
                out.push(action(
                    "close",
                    json!(if matches!(self.kind, Dialog | Drawer) {
                        "mask"
                    } else {
                        "outside"
                    }),
                ))
            }
            self.state.pressed = at;
            if let Some(target) = self.state.target(at) {
                match target.intent {
                    Intent::Hold => self.state.hold = Some(Instant::now()),
                    Intent::Edit if self.kind == SuggestInput && !open(&self.props) => {
                        out.push(action("open", Value::Null))
                    }
                    _ => {}
                }
            }
            out.extend(self.drag(false));
        } else {
            if self.state.resize_drag.is_some() {
                self.drag(true);
                self.state.resize_drag = None;
                self.state.input_area = None;
            }
            let s = &mut self.state;
            s.hold = None;
            let pressed = s.pressed.take();
            if let Some(Intent::TransferRow(row)) = s.target(pressed).map(|t| t.intent.clone()) {
                if pressed != at {
                    return s.transfer.drop_row(&row, s.pointer);
                }
            }
            if let Some(source) = s.dragging.take() {
                if let (
                    Some(Target {
                        intent: Intent::Node(node, _),
                        bounds,
                    }),
                    Some((_, y)),
                ) = (s.target(at), s.pointer)
                {
                    if node["id"] != source["id"] {
                        let position = drop_position(*bounds, y);
                        out.push(if self.kind == Tree {
                            action(
                                "gt-drop",
                                json!({"draggedNode":source,"node":node,"position":position}),
                            )
                        } else {
                            action("gt-node-drop", json!({"node":node,"position":position}))
                        });
                    }
                }
                out.push(action("gt-dragend", Value::Null));
                return out;
            }
            if let Some(t) = s.target(pressed) {
                if let Intent::Reorder(from) = t.intent {
                    if let Some(Intent::Reorder(to)) = s.target(at).map(|t| &t.intent) {
                        if *to != from {
                            out.push(action("reorder", json!({"from":from,"to":to})));
                            s.focus = at
                        }
                    }
                } else if pressed == at {
                    let intent = t.intent.clone();
                    out.extend(self.invoke(intent))
                }
            }
        }
        out
    }
    fn invoke(&mut self, intent: Intent) -> Vec<Action> {
        let s = &mut self.state;
        match intent {
            Intent::MenuRow {
                depth,
                index,
                disabled: false,
            } => {
                return vec![action("menu-pick", json!([depth, index]))];
            }
            Intent::TransferRow(row) => {
                // Selection changes which transfer buttons can receive the next click.
                s.input_area = None;
                return s.transfer.select(row);
            }
            Intent::Node(node, selectable) => {
                let id = node["id"].clone();
                if !selectable {
                    return vec![action("toggle", id)];
                }
                if s.last_selected
                    .take()
                    .is_some_and(|(prev, time)| prev == id && time.elapsed().as_millis() < 450)
                {
                    return vec![action("activate", id)];
                }
                s.last_selected = Some((id.clone(), Instant::now()));
                return vec![action("select", id)];
            }
            Intent::Emit(a) => {
                if self.kind == TransferBox {
                    s.transfer.activated(&a);
                }

                if self.kind == CompletionBurst {
                    s.changed = Some(Instant::now());
                    return vec![action("activate", Value::Null), a];
                }
                return vec![a];
            }
            Intent::Time(base, delta) => s.time = Some((base + delta).rem_euclid(1440)),
            Intent::Day(date) => s.date = date,
            Intent::Month(n) => s.month = (s.month + n).clamp(-100000, 100000),
            Intent::CommitColor => return colors::commit(&self.props, &s.edit.value),
            #[cfg(windows)]
            Intent::PickColor => return colors::native_dialog(&s.edit.value),
            #[cfg(windows)]
            Intent::PickPixel(scale) => s.picker = colors::PixelPicker::start(scale),
            Intent::PickFile => {
                if let Some(value) = pick_file(&self.props) {
                    return vec![action("change", value)];
                }
            }
            _ => {}
        }
        vec![]
    }
    pub fn ime_area(&self) -> Option<Rect> {
        self.state
            .target(self.state.focus)
            .filter(|_| self.state.editing())
            .map(|t| t.bounds)
    }
    pub fn composing(&self) -> bool {
        self.state.edit.composition.is_some()
    }
    pub fn preedit(&mut self, text: &str) {
        if self.state.editing() && self.props["readOnly"] != true {
            let e = &mut self.state.edit;
            if text.is_empty() {
                e.cancel_composition()
            } else {
                e.begin_composition(text)
            }
        }
    }
    pub fn insert(&mut self, text: &str) -> Vec<Action> {
        if !self.state.editing() || self.props["readOnly"] == true || self.props["disabled"] == true
        {
            return vec![];
        }
        let text = text
            .chars()
            .filter(|c| !c.is_control() || self.kind == Textarea && *c == '\n')
            .collect::<String>();
        if self.props["type"] == "number"
            && text
                .chars()
                .any(|c| !c.is_ascii_digit() && !".-+eE".contains(c))
        {
            return vec![];
        }
        let s = &mut self.state;
        s.edit.cancel_composition();
        s.manual_scroll = false;
        s.edit.insert_text(&text);
        s.dirty = true;
        if self.kind == ColorPicker {
            s.input_area = None;
            return vec![];
        }
        let query = matches!(self.kind, CommandPalette | FontPicker);
        let mut out = vec![action(
            if query { "query" } else { "input" },
            json!(s.edit.value),
        )];
        if self.kind == SuggestInput && !open(&self.props) {
            out.push(action("open", Value::Null))
        }
        out
    }
    pub fn key(
        &mut self,
        key: KeyCode,
        down: bool,
        mods: ModifiersState,
        typed: Option<&str>,
    ) -> Vec<Action> {
        use KeyCode::*;
        let s = &mut self.state;
        if !down {
            if key == Space {
                s.hold = None
            }
            return vec![];
        }
        if self.props["disabled"] == true {
            return vec![];
        }
        #[cfg(windows)]
        if s.picker.is_some() {
            if key == Escape {
                s.picker = None;
            }
            return vec![];
        }
        if self.kind == Menu && (key != Tab || menu::visible(&self.props)) {
            return menu::key_action(key, menu::visible(&self.props))
                .into_iter()
                .collect();
        }
        if key == Escape {
            if self.kind == CommandPalette && !s.edit.value.is_empty() {
                return vec![action("query", json!(""))];
            }
            if s.edit.composition.is_some() {
                s.edit.cancel_composition();
                return vec![];
            }
            s.hold = None;
            if (open(&self.props) && self.kind != Disclosure) || self.kind == CommandPalette {
                return vec![action("close", json!("escape"))];
            }
            return vec![];
        }
        let back = key == Tab && mods.shift_key() || matches!(key, ArrowLeft | ArrowUp);
        let arrow = matches!(key, ArrowUp | ArrowDown | ArrowLeft | ArrowRight);
        if s.editing()
            && key != Tab
            && !(matches!(key, ArrowUp | ArrowDown)
                && matches!(self.kind, CommandPalette | SuggestInput | FontPicker))
        {
            s.manual_scroll = false;
            let e = &mut s.edit;
            let control = mods.control_key() || mods.super_key();
            let n = e.value.chars().count();
            let range = e.selection.range();
            match key {
                KeyA if control => e.set_selection(TextSelection::new(0, n)),
                KeyV if control => {
                    if let Ok(text) = arboard::Clipboard::new().and_then(|mut c| c.get_text()) {
                        return self.insert(&text);
                    }
                }
                KeyC | KeyX if control && self.props["type"] != "password" => {
                    let selected = e
                        .value
                        .chars()
                        .skip(range.start)
                        .take(range.len())
                        .collect::<String>();
                    if arboard::Clipboard::new()
                        .and_then(|mut c| c.set_text(selected))
                        .is_ok()
                        && key == KeyX
                    {
                        return self.insert("");
                    }
                }
                ArrowUp | ArrowDown | Home | End
                    if self.kind == Textarea && !control && !s.visual_lines.is_empty() =>
                {
                    let head = e.selection.head;
                    let line = s
                        .visual_lines
                        .iter()
                        .rposition(|&(start, _)| start <= head)
                        .unwrap_or(0);
                    let (start, end) = s.visual_lines[line];
                    let cursor = match key {
                        Home => start,
                        End => end,
                        _ => {
                            let next = if key == ArrowUp {
                                line.saturating_sub(1)
                            } else {
                                (line + 1).min(s.visual_lines.len() - 1)
                            };
                            let (a, b) = s.visual_lines[next];
                            (a + head - start).min(b)
                        }
                    };
                    e.set_selection(TextSelection::new(
                        if mods.shift_key() {
                            e.selection.anchor
                        } else {
                            cursor
                        },
                        cursor,
                    ));
                }
                ArrowLeft | ArrowRight | Home | End => e.move_cursor(
                    match key {
                        ArrowLeft => -1,
                        ArrowRight => 1,
                        Home => -(n as isize),
                        _ => n as isize,
                    },
                    mods.shift_key(),
                ),
                Backspace | Delete if self.props["readOnly"] != true => {
                    if range.is_empty() {
                        e.move_cursor(if key == Backspace { -1 } else { 1 }, true)
                    }
                    return self.insert("");
                }
                Enter | NumpadEnter => {
                    if self.kind == Textarea && !control {
                        return self.insert("\n");
                    }
                    if matches!(self.kind, CommandPalette | FontPicker | SuggestInput) {
                        if let Some(result) = s.targets.iter().find(|t| match &t.intent {
                            Intent::Emit(a) => {
                                matches!(a.name, "activate" | "change") && !a.value.is_null()
                            }
                            _ => false,
                        }) {
                            let intent = result.intent.clone();
                            return self.invoke(intent);
                        }
                        if self.kind != SuggestInput {
                            return vec![];
                        }
                    }
                    if self.kind == ColorPicker {
                        return colors::commit(&self.props, &e.value);
                    }
                    s.dirty = false;
                    return vec![action("change", json!(e.value))];
                }
                _ if !control => {
                    if let Some(text) = typed.filter(|t| !t.chars().any(char::is_control)) {
                        return self.insert(text);
                    }
                }
                _ => {}
            }
            return vec![];
        }
        let n = s
            .targets
            .iter()
            .take_while(|t| !matches!(t.intent, Intent::Resize(_)))
            .count();
        if n == 0 {
            return vec![];
        }
        if matches!(self.kind, Range | SliderField | CompareSlider)
            && (arrow || matches!(key, Home | End))
        {
            let v = num(&self.props, "value", 0.);
            let step = num(&self.props, "step", 1.);
            let next = match key {
                Home => num(&self.props, "min", 0.),
                End => num(&self.props, "max", 100.),
                ArrowLeft | ArrowDown => v - step,
                _ => v + step,
            };
            return vec![action("change", json!(next))];
        }
        if arrow && self.kind == ReorderList {
            if let Some(Intent::Reorder(from)) = s.target(s.focus).map(|t| &t.intent) {
                let to = if back {
                    from.saturating_sub(1)
                } else {
                    (*from + 1).min(array(&self.props, "items").len().saturating_sub(1))
                };
                let out = action("reorder", json!({"from":from,"to":to}));
                s.focus = Some(to.saturating_sub(s.scroll));
                return vec![out];
            }
        }
        if matches!(self.kind, CommandPalette | SuggestInput | FontPicker)
            && !arrow
            && s.focus.is_some()
            && !s.editing()
            && typed.is_some_and(|text| text.chars().all(|c| !c.is_control()))
            && key != Space
        {
            if let Some(i) = s.targets.iter().position(|t| t.intent == Intent::Edit) {
                s.focus = Some(i);
                return self.insert(typed.unwrap());
            }
        }
        if key == Tab || arrow {
            let mut focus = s.focus.map_or(if back { n - 1 } else { 0 }, |i| {
                if back {
                    (i + n - 1) % n
                } else {
                    (i + 1) % n
                }
            });
            if arrow && self.kind == CommandPalette && n > 1 && focus == 0 {
                focus = if back { n - 1 } else { 1 }
            }
            if arrow && self.kind == Kind::Select && !open(&self.props) {
                return vec![action("activate", Value::Null)];
            }
            if arrow
                && open(&self.props)
                && matches!(self.kind, Kind::Select | SuggestInput | FontPicker)
                && n > 1
                && focus == 0
            {
                focus = if back { n - 1 } else { 1 }
            }
            if open(&self.props)
                && matches!(
                    self.kind,
                    Kind::Select
                        | FontPicker
                        | ColorPicker
                        | TimePicker
                        | DatePicker
                        | DateTimePicker
                )
                && n > 1
                && focus == 0
            {
                focus = if back { n - 1 } else { 1 };
            }
            let mut out = self.blur();
            self.state.focus = Some(focus);
            out.push(action("focus", Value::Null));
            if arrow && self.kind == Tabs {
                out.extend(self.invoke(self.state.targets[focus].intent.clone()))
            }
            return out;
        }
        if matches!(key, Enter | NumpadEnter | Space) {
            let i = s.focus.unwrap_or(0).min(n - 1);
            s.focus = Some(i);
            let intent = s.targets[i].intent.clone();
            if intent == Intent::Hold {
                if key == Space {
                    s.hold.get_or_insert_with(Instant::now);
                }
                return vec![];
            }
            return self.invoke(intent);
        }
        vec![]
    }
}
#[cfg(windows)]
fn pick_file(props: &Value) -> Option<Value> {
    use windows_sys::Win32::UI::Controls::Dialogs::*;
    let multiple = props["multiple"] == true;
    let patterns = text(props, "accept", "")
        .split(',')
        .filter(|v| v.trim().starts_with('.'))
        .map(|v| format!("*{}", v.trim()))
        .collect::<Vec<_>>()
        .join(";");
    let filter = if patterns.is_empty() {
        "All files\0*.*\0\0".to_string()
    } else {
        format!("{patterns}\0{patterns}\0All files\0*.*\0\0")
    }
    .encode_utf16()
    .collect::<Vec<_>>();
    let mut buf = vec![0u16; 32768];
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        lpstrFile: buf.as_mut_ptr(),
        nMaxFile: buf.len() as u32,
        lpstrFilter: filter.as_ptr(),
        Flags: OFN_EXPLORER
            | OFN_FILEMUSTEXIST
            | OFN_NOCHANGEDIR
            | if multiple { OFN_ALLOWMULTISELECT } else { 0 },
        ..Default::default()
    };
    // The dialog is synchronous. The UTF-16 filter and file buffer outlive the call.
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        return None;
    }
    let mut parts = buf
        .split(|v| *v == 0)
        .take_while(|s| !s.is_empty())
        .map(String::from_utf16_lossy);
    let base = parts.next()?;
    let mut paths = parts.collect::<Vec<_>>();
    if paths.is_empty() {
        paths.push(
            std::path::Path::new(&base)
                .file_name()?
                .to_string_lossy()
                .into_owned(),
        )
    }
    Some(if multiple {
        json!(paths)
    } else {
        json!(paths[0])
    })
}
#[cfg(not(windows))]
fn pick_file(props: &Value) -> Option<Value> {
    let mut command = std::process::Command::new(if cfg!(target_os = "macos") {
        "osascript"
    } else {
        "zenity"
    });
    let multiple = props["multiple"] == true;
    if cfg!(target_os = "macos") {
        command.args(["-e", "POSIX path of (choose file)"]);
    } else {
        command.arg("--file-selection");
        if multiple {
            command.args(["--multiple", "--separator=\n"]);
        }
    }
    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let chosen = String::from_utf8(output.stdout).ok()?;
    let names = chosen
        .lines()
        .filter_map(|s| {
            std::path::Path::new(s)
                .file_name()
                .map(|name| name.to_string_lossy())
        })
        .collect::<Vec<_>>();
    Some(if multiple {
        json!(names)
    } else {
        json!(names.first()?)
    })
}
