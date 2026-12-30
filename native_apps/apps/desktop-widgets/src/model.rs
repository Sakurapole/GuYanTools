use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    path::PathBuf,
};

pub type Id = u32;
pub const MAX_CARDS: usize = 12;
pub const MAX_RULES: usize = 48;
// A multi-select move may persist hundreds of physical coordinates and slots.
pub const MAX_LAYOUT: usize = 256 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Desktop,
    Folder,
    Plugin,
    // Read-only v1 tags. migrate_plugins replaces these before displaying a layout.
    Resources,
    Note,
    Wallpaper,
    Clock,
}

impl Kind {
    pub fn title(self) -> &'static str {
        match self {
            Self::Desktop => "收纳盒",
            Self::Folder => "映射文件夹",
            _ => "插件组件",
        }
    }

    pub fn files(self) -> bool {
        matches!(self, Self::Desktop | Self::Folder)
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ColorMode {
    #[default]
    FollowApp,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Material {
    #[default]
    FollowApp,
    Normal,
    Acrylic,
    #[serde(rename = "liquid-glass")]
    LiquidGlass,
}

impl Material {
    pub fn translucent(self) -> bool {
        matches!(self, Self::Acrylic | Self::LiquidGlass)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Look {
    pub color_mode: ColorMode,
    pub material: Material,
    pub palette: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custom_color: Option<String>,
    pub opacity: i32,
    pub hover_opaque: bool,
    pub radius: i32,
    pub border: bool,
    pub title_bar: bool,
    pub title_shade: i32,
    pub title_bottom: bool,
    pub title_size: i32,
    pub tab_size: i32,
    pub blur: i32,
    pub tabs_bottom: bool,
    pub icon_size: i32,
    pub font_size: i32,
    pub font: String,
    pub shadow: bool,
    pub picture: Option<PathBuf>,
    pub cover: bool,
}

impl Default for Look {
    fn default() -> Self {
        Self {
            color_mode: ColorMode::default(),
            material: Material::default(),
            palette: 0,
            custom_color: None,
            opacity: 72,
            hover_opaque: true,
            radius: 18,
            border: true,
            title_bar: true,
            title_shade: 10,
            title_bottom: false,
            title_size: 14,
            tab_size: 12,
            blur: 0,
            tabs_bottom: false,
            icon_size: 34,
            font_size: 13,
            font: "Microsoft YaHei UI".into(),
            shadow: true,
            picture: None,
            cover: true,
        }
    }
}

/// Accept the two common CSS hex lengths, with or without the leading '#'.
/// Alpha is controlled independently by Look::opacity.
pub fn parse_rgb(value: &str) -> Option<u32> {
    let value = value.trim();
    let hex = value.strip_prefix('#').unwrap_or(value);
    if !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    match hex.len() {
        3 => Some(hex.bytes().fold(0, |rgb, byte| {
            (rgb << 8) | ((byte as char).to_digit(16).unwrap() * 17)
        })),
        6 => u32::from_str_radix(hex, 16).ok(),
        _ => None,
    }
}

impl Look {
    pub fn dark(&self, host_dark: bool) -> bool {
        match self.color_mode {
            ColorMode::FollowApp => host_dark,
            ColorMode::Dark => true,
            ColorMode::Light => false,
        }
    }

    pub fn resolved_material(&self, host: Material) -> Material {
        match self.material {
            Material::FollowApp => host,
            material => material,
        }
    }

    fn validate(&self) -> bool {
        (0..=5).contains(&self.palette)
            && self.custom_color.as_ref().is_none_or(|hex| {
                hex.len() == 7
                    && hex.starts_with('#')
                    && hex.trim() == hex
                    && parse_rgb(hex).is_some()
            })
            && (30..=100).contains(&self.opacity)
            && (0..=30).contains(&self.radius)
            && (0..=50).contains(&self.title_shade)
            && (11..=22).contains(&self.title_size)
            && (10..=16).contains(&self.tab_size)
            && (0..=16).contains(&self.blur)
            && (24..=54).contains(&self.icon_size)
            && (11..=18).contains(&self.font_size)
            && label(&self.font, 64)
    }
}

// Coordinates are logical pixels relative to the monitor's work area.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    pub monitor: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub work_width: i32,
    pub work_height: i32,
}

/// Stored as a name in layouts. The first three choices also match the legacy
/// global preference. Both settings panels reserve index zero for inheritance.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FileOrder {
    Name,
    Modified,
    Category,
    Extension,
    Size,
}

impl FileOrder {
    pub const CHOICES: [(Option<Self>, &'static str); 6] = [
        (None, "跟随全局"),
        (Some(Self::Name), "按名称"),
        (Some(Self::Modified), "最近修改优先"),
        (Some(Self::Category), "按分类"),
        (Some(Self::Extension), "按文件类型"),
        (Some(Self::Size), "大文件优先"),
    ];

    pub fn index(order: Option<Self>) -> usize {
        Self::CHOICES
            .iter()
            .position(|(key, _)| *key == order)
            .unwrap_or(0)
    }

    pub fn short_title(self) -> &'static str {
        match self {
            Self::Name => "名称",
            Self::Modified => "时间",
            Self::Category => "分类",
            Self::Extension => "类型",
            Self::Size => "大小",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Binding {
    pub key: String,
    pub instance_id: String,
    pub workspace: String,
    pub installed_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: Id,
    pub title: String,
    pub kind: Kind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<Binding>,
    pub pos: Placement,
    pub visible: bool,
    pub locked: bool,
    pub folded: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hover_expand: Option<bool>,
    #[serde(default)]
    pub list_view: bool,
    #[serde(default)]
    pub click_through: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_order: Option<FileOrder>,
    pub folder: Option<PathBuf>,
    pub look: Option<Look>,
    #[serde(default)]
    pub note: String,
    /// Version 1 layouts may contain a protected desktop surface.
    #[serde(default)]
    pub surface: bool,
}

impl Card {
    pub fn effective_order(&self, options: &Options) -> FileOrder {
        self.file_order.unwrap_or(match options.sort {
            1 => FileOrder::Modified,
            2 => FileOrder::Category,
            _ => FileOrder::Name,
        })
    }

    fn new(id: Id, kind: Kind, slot: usize) -> Self {
        let (width, height) = match kind {
            Kind::Desktop | Kind::Folder => (352, 296),
            _ => (328, 192),
        };
        let slot = slot as i32;
        Self {
            id,
            kind,
            plugin: None,
            title: kind.title().into(),
            visible: true,
            locked: false,
            folded: false,
            hover_expand: None,
            list_view: false,
            click_through: false,
            file_order: None,
            folder: None,
            look: None,
            note: String::new(),
            surface: false,
            pos: Placement {
                monitor: String::new(),
                x: 28 + slot / 2 * 370,
                y: 28 + slot % 2 * 316,
                width,
                height,
                work_width: 0,
                work_height: 0,
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub title: String,
    pub pattern: String,
    pub suffix: String,
    pub target: Id,
    pub enabled: bool,
}

impl Rule {
    pub fn new(title: &str, suffix: &str, target: Id) -> Self {
        Self {
            title: title.into(),
            pattern: "*".into(),
            suffix: suffix.into(),
            target,
            enabled: true,
        }
    }

    pub fn check(&self, cards: &[Card]) -> Result<(), &'static str> {
        if !label(&self.title, 24) || !label(&self.pattern, 96) || !label(&self.suffix, 256) {
            return Err("请填写标题、文件名与后缀，任意值可填 *");
        }
        if !cards
            .iter()
            .any(|c| c.id == self.target && c.kind == Kind::Desktop)
        {
            return Err("规则目标必须是现有桌面收纳盒");
        }
        if self.pattern.contains(['/', '\\', ':'])
            || self.suffix.split([';', '；', ',', '，']).any(|part| {
                let ext = part.trim();
                !matches!(ext, "*" | "\\")
                    && (ext.trim_matches('.').is_empty()
                        || ext.contains(['/', '\\', ':', '*', '?']))
            })
        {
            return Err("文件名可含 * 和 ?，后缀用分号分隔，目录填 \\");
        }
        Ok(())
    }
}

pub fn label(value: &str, limit: usize) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= limit
        && !value.chars().any(char::is_control)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Options {
    pub watch: bool,
    pub hidden: bool,
    pub hover_expand: bool,
    pub hover_tabs: bool,
    pub navigate: bool,
    pub animations: bool,
    pub double_click: bool,
    pub desktop_menu: bool,
    pub collect_unmatched: bool,
    pub group_folders: bool,
    pub native_menu: bool,
    pub snap: bool,
    pub adapt: bool,
    pub sort: i32,
    pub daily: bool,
    pub keep_days: i32,
    pub toggle_key: String,
    pub refresh_key: String,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            watch: true,
            hidden: false,
            hover_expand: true,
            hover_tabs: false,
            navigate: true,
            animations: true,
            double_click: false,
            desktop_menu: false,
            collect_unmatched: true,
            group_folders: true,
            native_menu: false,
            snap: true,
            adapt: true,
            sort: 0,
            daily: true,
            keep_days: 7,
            toggle_key: String::new(),
            refresh_key: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub version: u32,
    pub cards: Vec<Card>,
    pub rules: Vec<Rule>,
    pub options: Options,
    pub look: Look,
    #[serde(default)]
    pub pins: BTreeMap<String, Id>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub box_stacks: Vec<BoxStack>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub desktop_positions: BTreeMap<String, crate::placement::Point>,
    /// Stable monitor-local slots. Older v1 layouts only had physical positions.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub icon_slots: BTreeMap<String, IconSlot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IconSlot {
    pub monitor: String,
    pub column: i32,
    pub row: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoxStack {
    pub members: Vec<Id>,
    pub active: Id,
}

impl Default for Layout {
    fn default() -> Self {
        let mut files = Card::new(1, Kind::Desktop, 1);
        files.title = "桌面文件".into();
        let mut apps = Card::new(2, Kind::Desktop, 0);
        apps.title = "快捷入口".into();
        apps.pos.height = 260;
        files.pos.y = 308;
        files.pos.height = 334;
        Self {
            version: 1,
            cards: vec![files, apps, {
                let mut sample=Card::new(3,Kind::Plugin,2);
                sample.title="示例卡片".into();
                sample.plugin=Some(Binding{key:"preview.example/sample".into(),instance_id:String::new(),workspace:String::new(),installed_at:String::new()});
                sample
            }],
            rules: vec![
                Rule::new("快捷方式", ".lnk;.url;.appref-ms;.exe", 2),
                Rule::new("目录", "\\", 1),
                Rule::new(
                    "文档",
                    ".doc;.docx;.xls;.xlsx;.ppt;.pptx;.pdf;.md;.txt;.csv;.rtf;.odt;.html;.htm;.xml;.ofd;.xps",
                    1,
                ),
                Rule::new(
                    "图片",
                    ".jpg;.jpeg;.png;.bmp;.gif;.psd;.svg;.webp;.heic;.tif;.tiff;.ico;.ai;.cur",
                    1,
                ),
                Rule::new("压缩包", ".zip;.rar;.7z;.tar;.gz;.bz2;.xz;.gzip;.lzma;.zipx;.z01;.tgz", 1),
                Rule::new("影音", ".mp3;.flac;.wav;.aac;.mp4;.mov;.mkv;.avi;.webm", 1),
            ],
            options: Options::default(),
            look: Look::default(),
            pins: BTreeMap::new(),
            box_stacks: Vec::new(),
            desktop_positions: BTreeMap::new(),
            icon_slots:BTreeMap::new(),
        }
    }
}

impl Layout {
    /// Legacy shapes retain only layout data. They cannot execute a command
    /// until the host supplies a matching enabled and authorized contribution.
    pub fn migrate_plugins(&mut self) -> bool {
        let mut changed = false;
        for card in &mut self.cards {
            let key = match card.kind {
                Kind::Clock => "guyantools.desktop-clock/clock",
                Kind::Resources => "guyantools.desktop-monitor/usage",
                Kind::Note => "guyantools.desktop-notes/note",
                Kind::Wallpaper => "guyantools.wallpaper-engine/controls",
                _ => continue,
            };
            card.kind = Kind::Plugin;
            card.plugin = Some(Binding {
                key: key.into(),
                instance_id: String::new(),
                workspace: String::new(),
                installed_at: String::new(),
            });
            changed = true;
        }
        changed
    }

    /// The first-run layout stays empty until the user creates a managed box.
    pub fn desktop_mode_default() -> Self {
        Self {
            version: 1,
            cards: vec![],
            rules: vec![],
            options: Options {
                collect_unmatched: false,
                ..Default::default()
            },
            look: Look::default(),
            pins: BTreeMap::new(),
            box_stacks: Vec::new(),
            desktop_positions: BTreeMap::new(),
            icon_slots: BTreeMap::new(),
        }
    }

    pub fn card(&self, id: Id) -> Option<&Card> {
        self.cards.iter().find(|card| card.id == id)
    }

    pub fn card_mut(&mut self, id: Id) -> Option<&mut Card> {
        self.cards.iter_mut().find(|card| card.id == id)
    }

    pub fn stack(&self, id: Id) -> Option<&BoxStack> {
        self.box_stacks.iter().find(|s| s.members.contains(&id))
    }

    pub fn shown(&self, card: &Card) -> bool {
        card.visible
            && self.stack(card.id).is_none_or(|s| {
                let active = s
                    .members
                    .iter()
                    .copied()
                    .find(|&id| id == s.active && self.card(id).is_some_and(|c| c.visible))
                    .or_else(|| {
                        s.members
                            .iter()
                            .copied()
                            .find(|&id| self.card(id).is_some_and(|c| c.visible))
                    });
                active == Some(card.id)
            })
    }

    pub fn set_position(&mut self, id: Id, pos: Placement) {
        for card in &mut self.cards {
            if card.id == id
                || self
                    .box_stacks
                    .iter()
                    .any(|s| s.members.contains(&id) && s.members.contains(&card.id))
            {
                card.pos = pos.clone();
            }
        }
    }

    pub fn merge_boxes(&mut self, source: Id, target: Id) -> bool {
        let eligible = |id| {
            self.card(id)
                .is_some_and(|c| c.kind == Kind::Desktop && !c.surface)
        };
        if source == target
            || !eligible(source)
            || !eligible(target)
            || self
                .stack(source)
                .is_some_and(|s| s.members.contains(&target))
        {
            return false;
        }
        let pos = self.card(target).unwrap().pos.clone();
        let members = |id| {
            self.stack(id)
                .map_or_else(|| vec![id], |s| s.members.clone())
        };
        let mut combined = members(target);
        combined.extend(members(source));
        self.box_stacks
            .retain(|s| !s.members.contains(&source) && !s.members.contains(&target));
        self.box_stacks.push(BoxStack {
            members: combined,
            active: target,
        });
        self.set_position(target, pos);
        true
    }

    pub fn detach_box(&mut self, id: Id) {
        self.box_stacks.retain_mut(|s| {
            s.members.retain(|&member| member != id);
            if s.active == id {
                s.active = s.members.first().copied().unwrap_or_default();
            }
            s.members.len() > 1
        });
    }

    pub fn selection(&self) -> Id {
        self.cards.first().map_or(0, |c| c.id)
    }

    /// Keep a user's boxes, themes, manual groups and non-file cards intact.
    pub fn add_presets(&mut self) -> Result<Id, &'static str> {
        if !self.rules.is_empty() {
            return Err("已有自定义规则，请在整理规则中编辑");
        }
        let mut next = self.clone();
        let first = next.fallback();
        let files = if first == 0 {
            let id = next.add(Kind::Desktop)?;
            next.card_mut(id).unwrap().title = "桌面文件".into();
            id
        } else {
            first
        };
        let apps = if let Some(card) = next
            .cards
            .iter()
            .find(|c| c.kind == Kind::Desktop && c.id != files)
        {
            card.id
        } else if next.cards.len() < MAX_CARDS {
            let id = next.add(Kind::Desktop)?;
            next.card_mut(id).unwrap().title = "快捷入口".into();
            id
        } else {
            files
        };
        next.rules = Layout::default().rules;
        for r in &mut next.rules {
            r.target = if r.target == 2 { apps } else { files };
        }
        next.validate()?;
        *self = next;
        Ok(files)
    }

    pub fn fallback(&self) -> Id {
        self.cards
            .iter()
            .find(|card| card.kind == Kind::Desktop && card.surface)
            .or_else(|| self.cards.iter().find(|card| card.kind == Kind::Desktop))
            .map_or(0, |c| c.id)
    }

    pub fn add(&mut self, kind: Kind) -> Result<Id, &'static str> {
        if self.cards.len() >= MAX_CARDS {
            return Err("最多同时放置 12 张组件");
        }
        let id = self.cards.iter().map(|c| c.id).max().unwrap_or(0) + 1;
        let mut card = Card::new(id, kind, self.cards.len());
        if self.cards.iter().any(|c| c.kind == kind) {
            card.title = format!("{} {}", kind.title(), id);
        }
        self.cards.push(card);
        Ok(id)
    }

    pub fn remove(&mut self, id: Id) -> Result<(), &'static str> {
        self.detach_box(id);
        self.cards.retain(|c| c.id != id);
        let other = self.fallback();
        self.rules.retain(|rule| rule.target != id || other != 0);
        for rule in &mut self.rules {
            if rule.target == id {
                rule.target = other;
            }
        }
        self.pins.retain(|_, v| other != 0 && *v != id);
        Ok(())
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        let mut ids = HashSet::new();
        if self.version != 1
            || self.cards.len() > MAX_CARDS
            || (self.fallback() == 0 && (!self.rules.is_empty() || !self.pins.is_empty()))
            || self.rules.len() > MAX_RULES
            || self.pins.len() > 512
            || !self.look.validate()
            || !(0..=2).contains(&self.options.sort)
            || !(1..=30).contains(&self.options.keep_days)
            || self.options.toggle_key.len() > 64
            || self.options.refresh_key.len() > 64
        {
            return Err("布局版本、数量或设置超出支持范围");
        }
        let mut instances = HashSet::new();
        for c in &self.cards {
            if (c.kind == Kind::Plugin) != c.plugin.is_some()
                || c.plugin.as_ref().is_some_and(|b| {
                    !label(&b.key, 320)
                        || !b.key.contains('/')
                        || b.workspace.len() > 512
                        || b.installed_at.len() > 128
                        || c.folder.is_some()
                        || c.surface
                        || (!b.instance_id.is_empty()
                            && (!b.instance_id.starts_with("card-")
                                || b.instance_id.len() > 160
                                || !b
                                    .instance_id
                                    .bytes()
                                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
                                || !instances.insert(&b.instance_id)))
                })
            {
                return Err("插件卡片标识无效");
            }
            let p = &c.pos;
            if c.id == 0
                || c.id > 1_000_000
                || !ids.insert(c.id)
                || !label(&c.title, 32)
                || c.look.as_ref().is_some_and(|look| !look.validate())
                || (!c.kind.files()
                    && (c.list_view
                        || c.file_order.is_some()
                        || (c.click_through && c.kind != Kind::Plugin)))
                || c.note.chars().count() > 1500
                || !(264..=1600).contains(&p.width)
                || !(164..=1200).contains(&p.height)
                || p.monitor.len() > 128
                || [p.x, p.y, p.work_width, p.work_height]
                    .iter()
                    .any(|v| !(0..=131072).contains(v))
            {
                return Err("组件名称、标识、样式或位置无效");
            }
        }
        for rule in &self.rules {
            rule.check(&self.cards)?;
        }
        let mut members = HashSet::new();
        if self.box_stacks.iter().any(|s| {
            s.members.len() < 2
                || !s.members.contains(&s.active)
                || s.members.iter().any(|&id| {
                    !members.insert(id)
                        || !self
                            .card(id)
                            .is_some_and(|c| c.kind == Kind::Desktop && !c.surface)
                })
        }) {
            return Err("合并收纳盒的成员无效");
        }
        if self.pins.iter().any(|(name, id)| {
            let valid_name = if let Some(key) = name.strip_prefix("archive:") {
                key.split_once(':').is_some_and(|(group, leaf)| {
                    label(group, 255) && label(leaf, 255) && !leaf.contains(':')
                })
            } else {
                label(name.strip_prefix("public:").unwrap_or(name), 255)
            };
            !valid_name
                || name.contains(['/', '\\'])
                || (*id != 0 && !self.card(*id).is_some_and(|c| c.kind == Kind::Desktop))
        }) {
            return Err("手动分组已失效");
        }
        if self.icon_slots.iter().any(|(path, slot)| {
            !self.desktop_positions.contains_key(path)
                || slot.monitor.len() > 128
                || !(0..=8192).contains(&slot.column)
                || !(0..=8192).contains(&slot.row)
        }) {
            return Err("图标网格位置无效");
        }
        if self.desktop_positions.iter().any(|(name, point)| {
            name.is_empty()
                || name.contains('\0')
                || !(-131_072..=131_072).contains(&point.x)
                || !(-131_072..=131_072).contains(&point.y)
        }) {
            return Err("桌面图标位置无效");
        }
        if serde_json::to_vec(self).map_or(true, |data| data.len() > MAX_LAYOUT) {
            return Err("布局数据过大，请减少手动分组或组件文本");
        }
        Ok(())
    }

    // A portable layout carries appearance and rules, never local access decisions.
    pub fn portable(&self) -> Self {
        let mut copy = self.clone();
        copy.look.picture = None;
        copy.options.toggle_key.clear();
        copy.options.double_click = false;
        copy.options.desktop_menu = false;
        copy.options.refresh_key.clear();
        copy.pins.clear();
        copy.desktop_positions.clear();
        copy.icon_slots.clear();
        for card in &mut copy.cards {
            card.folder = None;
            if let Some(b) = &mut card.plugin {
                b.workspace.clear();
                b.installed_at.clear();
                b.instance_id.clear();
            }
            if let Some(look) = card.look.as_mut() {
                look.picture = None;
            }
        }
        copy
    }
}
