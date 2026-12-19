import { sizes, variants } from './matrix.mjs';
import { header } from './emit.mjs';
import { rgba, rustNumber as number } from './foundation.mjs';
import { interactionRule } from './interaction.mjs';

const name = (s) => s.replace(/(^|-)([a-z])/g, (_, dash, ch) => ch.toUpperCase());

function rustColor(role, kit) {
  if (role === 'white') return kit === 'gpui' ? 'gpui::rgb(0xffffff)' : 'Color(1.0,1.0,1.0,1.0)';
  if (kit === 'gpui') {
    if (role === 'transparent') return 'gpui::rgba(0)';
    if (role === 'overlay') return 't.overlay';
    if (role === 'danger-soft') return rgba(role, kit);
    const alias = { 'primary-action-text': 'action_text', 'text-muted': 'muted' }[role];
    return `gpui::rgb(t.${alias ?? role.replaceAll('-', '_')})`;
  }
  if (role === 'transparent') return 'Color(0.0,0.0,0.0,0.0)';
  if (['overlay', 'text-muted', 'danger-soft'].includes(role)) return rgba(role, kit);
  return `t.${role.replaceAll('-', '_')}`;
}

function variantRule(control, kit, read) {
  const slint = kit === 'slint';
  const values = variants.map((v) =>
    interactionRule(kit, control.interaction[v], slint ? 'root.active' : 'self.active', read)
  );
  if (values.every((value) => value === values[0])) return values[0];
  if (slint)
    return variants
      .map((v, i) =>
        i === variants.length - 1 ? values[i] : `root.variant == "${v}" ? ${values[i]} :`
      )
      .join('\n        ');
  return `match self.variant {${variants.map((v, i) => `Variant::${name(v)}=>${values[i]},`).join('\n')}}`;
}

const metrics = [
  'fixed',
  'icon',
  'height',
  'labelHeight',
  'pairHeight',
  'radius',
  'gap',
  'padding',
  'font',
];
function rust(controls, kit) {
  const gpui = kit === 'gpui';
  const layouts = [];
  const paints = [];
  const motions = [];
  const policies = [];
  const color = ({ fill, stroke, ink }) =>
    `(${[fill, stroke, ink].map((c) => rustColor(c, kit)).join(', ')})`;
  for (const control of controls) {
    const kind = `Kind::${name(control.tag)}`;
    for (const size of sizes) {
      const m = control.metrics[size];
      layouts.push(
        `(${kind},Size::${name(size)})=>(${metrics.map((k) => number(m[k])).join(', ')}, ${JSON.stringify(m.family)}, ${m.weight}),`
      );
    }
    paints.push(`${kind}=>${variantRule(control, kit, color)},`);
    const motion = ({ offsetY, contentScale, iconScale }) =>
      `(${[offsetY, contentScale, iconScale].map(number).join(', ')})`;
    motions.push(`${kind}=>${variantRule(control, kit, motion)},`);
    policies.push(
      `${kind} => (${control.suffix},${control.circle},${control.block},${number(control.disabledOpacity)}),`
    );
  }
  const enumeration = (id, values) =>
    `#[derive(Clone, Copy, Debug, PartialEq)] pub enum ${id} {${values.map(name).join(',')}}`;
  return `${header}${gpui ? 'use gpui::Rgba as Color; use super::kit::{theme_tokens,ThemeMode};' : 'use guyantools_native_ui_kit_wgpu::{Color,ThemeMode,ThemePalette};'}
use super::row::Layout;
${enumeration(
  'Kind',
  controls.map((c) => c.tag)
)}
${enumeration('Size', sizes)}
${enumeration('Variant', variants)}

#[derive(Clone, Copy)]
pub struct Action<'a> {
  pub kind: Kind, pub size: Size, pub variant: Variant, pub disabled: bool, pub active: bool,
  pub hovered: bool, pub pressed: bool, pub focused: bool, pub reduced_motion: bool,
  pub press_progress: Option<f32>, pub hover_progress: Option<f32>,
  pub circle: bool, pub block_width: Option<f32>, pub prefix: &'a str, pub label: &'a str, pub suffix: &'a str,
}
impl<'a> Action<'a> {
  pub fn new(kind:Kind) -> Self {
    let variant=match kind {${controls.map((c) => `Kind::${name(c.tag)}=>Variant::${name(c.defaultVariant)},`).join('\n')}};
    Self{kind,size:Size::Md,variant,disabled:false,active:false,hovered:false,pressed:false,focused:false,reduced_motion:false,press_progress:None,hover_progress:None,circle:false,block_width:None,prefix:"",label:"",suffix:""}
  }
  pub fn from_story(id:&str, props:&'a serde_json::Value, available:f32) -> Option<Self> {
    let kind=match id {
      ${controls.map((c) => `"${c.tag.slice(3)}" => Kind::${name(c.tag)},`).join('\n')}
      _=>return None,
    };
    let mut action=Self::new(kind);
    let text=|key:&str| props[key].as_str().unwrap_or_default();
    action.size=match text("size"){${sizes.map((s) => `"${s}"=>Size::${name(s)},`).join('')} _=>action.size};
    action.variant=match text("variant"){${variants.map((v) => `"${v}"=>Variant::${name(v)},`).join('')} _=>action.variant};
    action.active=props["active"]==true;
    action.disabled=props["disabled"]==true;
    action.hovered=props["hovered"]==true;
    action.pressed=props["pressed"]==true;
    action.focused=props["focused"]==true;
    action.reduced_motion=props["reducedMotion"]==true;
    action.label=text("label");
    action.prefix=match kind{${controls.map((c) => `Kind::${name(c.tag)}=>text("${c.suffix ? 'prefix' : 'icon'}"),`).join('')}};
    action.suffix=text("suffix");
    action.circle=text("shape")=="circle";
    action.block_width=(props["block"]==true).then_some(available);
    Some(action)
  }
  pub(super) fn layout(self, mode: ThemeMode) -> Layout<'a> {
    let t=${gpui ? 'theme_tokens(mode)' : 'ThemePalette::from_mode(mode)'};
    let (fixed,icon,empty_height,label_height,pair_height,radius,gap,padding,font,family,weight)=match (self.kind,self.size){
      ${layouts.join('\n')}
    };
    let (allow_suffix,allow_circle,allow_block,opacity)=match self.kind {${policies.join('\n')}};
    let (fill,stroke,ink):(Color,Color,Color)=match self.kind {${paints.join('\n')}};
    let press_progress=self.press_progress.unwrap_or(if self.pressed {1.0}else{0.0}).clamp(0.0,1.0);
    let hover_progress=self.hover_progress.unwrap_or(if self.hovered {1.0}else{0.0}).clamp(0.0,1.0);
    let (target_offset,_,_)=match self.kind {${motions.join('\n')}};
    let target_content_scale=if self.kind == Kind::GtButton {0.97} else {1.0};
    let target_icon_scale=if self.kind == Kind::GtIconButton {0.9} else {1.0};
    let offset_y=if self.reduced_motion || self.disabled {0.0} else {target_offset*hover_progress*(1.0-press_progress)};
    let content_scale=if self.reduced_motion || self.disabled {1.0} else {1.0+(target_content_scale-1.0)*press_progress};
    let icon_scale=if self.reduced_motion || self.disabled {1.0} else {1.0+(target_icon_scale-1.0)*press_progress};
    let label=if self.label.trim().is_empty(){""}else{self.label};
    let suffix=if allow_suffix {self.suffix} else {""};
    let has_icon=!self.prefix.is_empty() || !suffix.is_empty();
    let height=if label.is_empty(){empty_height}else if has_icon{pair_height}else{label_height};
    let width=if allow_block && self.block_width.is_some(){self.block_width}else if label.is_empty() && fixed>0.0 {Some(fixed)}else{None};
    Layout { label, prefix:self.prefix, suffix, icon, font, family, weight, gap:if label.is_empty(){0.0}else{gap},
      padding:if label.is_empty(){0.0}else{padding}, height, width,
      radius:if allow_circle && self.circle {height/2.0}else{radius},
      opacity:if self.disabled{opacity}else{1.0}, fill, stroke, ink, offset_y, content_scale, icon_scale }
  }
}
`;
}

function slint(c) {
  const choose = (key, format = (n) => `${n}px`) => {
    const [sm, md, lg] = sizes.map((size) => format(c.metrics[size][key]));
    return sm === md && md === lg
      ? md
      : `(root.size == "sm" ? ${sm} : root.size == "lg" ? ${lg} : ${md})`;
  };
  const color = (role) => (['transparent', 'white'].includes(role) ? role : `UiTheme.${role}`);
  const paint = (property) => variantRule(c, 'slint', (p) => color(p[property]));
  const motion = (property, unit = '') => {
    const initial = unit ? '0px' : '1';
    const value = variantRule(c, 'slint', (p) => `${p[property]}${unit}`);
    return value === initial ? initial : `UiTheme.reduced-motion ? ${initial} : ${value}`;
  };
  const fixed = choose('fixed');
  const empty = choose('height'),
    label = choose('labelHeight'),
    pair = choose('pairHeight');
  const height =
    empty === label && label === pair
      ? empty
      : `root.label == "" ? ${empty} : root.has-icon ? ${pair} : ${label}`;
  const fields = [
    c.block && 'in property <length> block-width;',
    c.circle && 'in property <bool> circle;',
    c.suffix && 'in property <string> suffix;\n    trailing: root.suffix;',
  ].filter(Boolean);
  return `export component ${name(c.tag)} inherits ActionRow {
    ${fields.join('\n    ')}
    variant: "${c.defaultVariant}";
    icon-size: ${choose('icon')};
    label-size: ${choose('font')};
    label-family: ${choose('family', JSON.stringify)};
    label-weight: ${choose('weight', String)};
    spacing: root.label == "" ? 0px : ${choose('gap')};
    inset-x: root.label == "" ? 0px : ${choose('padding')};
    height: ${height};
    width: ${c.block ? 'root.block-width > 0px ? root.block-width : ' : ''}${fixed === '0px' ? '' : `root.label == "" ? ${fixed} : `}root.content-width;
    border-radius: ${c.circle ? 'root.circle ? self.height / 2 : ' : ''}${choose('radius')};
    opacity: root.disabled ? ${c.disabledOpacity} : 1;
    offset-y: ${motion('offsetY', 'px')};
    content-scale: ${motion('contentScale')};
    icon-scale: ${motion('iconScale')};
    background: ${paint('fill')};
    border-color: ${paint('stroke')};
    ink: ${paint('ink')};
}`;
}

export function emitActions(controls) {
  return {
    gpui: rust(controls, 'gpui'),
    wgpu: rust(controls, 'wgpu'),
    slint: `${header}import { ActionRow } from "row.slint";\nimport { UiTheme } from "../../ui/base.slint";\n\n${controls.map(slint).join('\n\n')}\n`,
  };
}
