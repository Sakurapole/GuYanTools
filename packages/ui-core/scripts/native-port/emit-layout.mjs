import assert from 'node:assert/strict';
import { rgba, rustNumber as n } from './foundation.mjs';
import { header } from './emit.mjs';

const align = { 'flex-start': 0, center: 0.5, 'flex-end': 1 };
const rust = `use serde_json::Value;
fn text(props:&Value, part:&str)->String {
    match &props[part] {
        Value::String(s)=>s.clone(), Value::Number(n)=>n.to_string(), _=>String::new()
    }
}`;

function gpui({ row, column, label, hint, value, border }) {
  const [top, right, bottom, left] = row.padding.map(n);
  const items = { 'flex-start': 'items_start', center: 'items_center', 'flex-end': 'items_end' }[
    row.align
  ];
  // GPUI caches nowrap measurement at the initial zero-width flex basis.
  // A one-line clamp instead remeasures the text at the final column width.
  const text = (style) => `div().font_family(${JSON.stringify(style.family)})
    .text_size(px(${n(style.font)})).line_height(px(${n(style.lineHeight)}))
    .font_weight(FontWeight(${n(style.weight)})).text_color(${rgba(style.ink, 'gpui')})
    ${style.ellipsis ? '.w_full().min_w_0().line_clamp(1).text_ellipsis()' : ''}.child(${style.part})`;
  return `${header}use super::kit::ThemeMode;
use gpui::{div,prelude::*,px,Div,FontWeight};
${rust}
pub fn element(mode:ThemeMode,props:&Value,available:f32,control:impl IntoElement+'static) -> Div {
    let label=text(props,"label");
    let hint=text(props,"hint");
    let value=text(props,"value");
    let column=div().flex().flex_col().flex_1().min_w_0().gap(px(${n(column.gap)}))
        .child(${text(label)})
        .when(!hint.is_empty(),|d|d.child(${text(hint)}));
    div().flex().flex_col().flex_none().w(px(available.min(440.)))
        .child(div().flex().flex_row().${items}().gap(px(${n(row.gap)}))
            .pt(px(${top})).pr(px(${right})).pb(px(${bottom})).pl(px(${left}))
            .min_h(px(${n(row.minHeight + row.padding[0] + row.padding[2])}))
            .child(column)
            .when(!value.is_empty(),|d| d.child(${text(value)}.flex_none().whitespace_nowrap()))
            .child(div().flex().flex_none().child(control)))
        .when(props["bordered"]!=false,|d|d.child(div().h(px(${n(border)})).bg(${rgba('border', 'gpui')})))
}`;
}

function wgpu({ row, column, label, hint, value, border }) {
  const text = (
    style
  ) => `TextStyle { family:${JSON.stringify(style.family)},weight:${style.weight},
    size:${n(style.font)},height:${n(style.lineHeight)},ink:${rgba(style.ink, 'wgpu')} }`;
  return `${header}#[path="flow.rs"] mod flow;
use flow::{FlexRow,TextStyle};
use guyantools_native_ui_kit_wgpu::{Canvas,Color,ThemeMode};
${rust}
pub fn paint(canvas:&mut Canvas,mode:ThemeMode,props:&Value,width:f32,height:f32,child:(f32,f32))->(f32,f32){
    let row=FlexRow {
        gap:${n(row.gap)},column_gap:${n(column.gap)},padding:[${row.padding.map(n).join(',')}],
        min_height:${n(row.minHeight)},align:${n(align[row.align])},
        divider:if props["bordered"]!=false {${n(border)}}else{0.},stroke:${rgba('border', 'wgpu')},
        title:${text(label)},description:${text(hint)},trailing:${text(value)},
    };
    row.paint(canvas,(width,height),(width-48.).clamp(0.,440.),
        [&text(props,"label"),&text(props,"hint"),&text(props,"value")],child)
}`;
}

function slint({ row, column, label, hint, value, border }) {
  const [top, right, bottom, left] = row.padding;
  const y = (h) => `${top}px + (root.inner-height - ${h}) * ${align[row.align]}`;
  const text = (style) => `text: root.v.${style.part}; color: UiTheme.${style.ink};
        font-family: ${JSON.stringify(style.family)}; font-size: ${style.font}px; font-weight: ${style.weight};
        vertical-alignment: center;${style.ellipsis ? ' overflow: elide;' : ''}`;
  return `${header}import { View, UiTheme } from "../../ui/base.slint";
import { GtSwitch } from "selection.slint";

export component GtSettingRow inherits Rectangle {
    in property <View> v;
    callback changed(bool);
    height: root.inner-height + ${top + bottom}px + (v.bordered ? ${border}px : 0px);
    private property <length> inner-height: max(${row.minHeight}px, root.column-height, control.height, trailing.height);
    private property <length> column-width: max(0px, trailing.x - ${left}px - (v.value == "" ? 0px : ${row.gap}px));
    private property <length> column-height: title.height + (v.hint == "" ? 0px : ${column.gap}px + detail.height);
    title := Text {
        x: ${left}px; y: ${y('root.column-height')}; width: root.column-width;
        height: root.v.label == "" ? 0px : ${label.lineHeight}px;
        ${text(label)}
    }
    detail := Text {
        x: title.x; y: title.y + title.height + ${column.gap}px; width: root.column-width;
        height: root.v.hint == "" ? 0px : max(${hint.lineHeight}px, self.preferred-height);
        wrap: word-wrap;
        ${text(hint)}
    }
    trailing := Text {
        x: control.x - ${row.gap}px - self.width; y: ${y('self.height')};
        width: root.v.value == "" ? 0px : self.preferred-width; height: ${value.lineHeight}px;
        ${text(value)}
    }
    control := GtSwitch {
        x: parent.width - ${right}px - self.width; y: ${y('self.height')};
        checked: root.v.checked; disabled: root.v.disabled; focused: root.v.focused;
        hovered: root.v.hovered; pressed: root.v.pressed;
        changed(next) => { root.changed(next); }
    }
    if v.bordered: Rectangle {
        y: parent.height - self.height; height: ${border}px; background: UiTheme.border;
    }
}
`;
}

export function emitLayouts(controls, compiled) {
  // This adapter consumes a flexible column + intrinsic text + switch contract.
  assert.equal(controls.length, 1);
  const [ir] = controls;
  assert.equal(ir.control, 'gt-switch');
  const child = compiled.find((c) => c.tag === ir.control);
  // A slotted host can override size via inherited variables; do not silently
  // render the standalone child if the composed instance was measured differently.
  assert.ok(
    child?.md && child.md.width === ir.extent.width && child.md.height === ir.extent.height,
    ir.tag + ': nested control size differs from ' + ir.control
  );
  return { slint: slint(ir), gpui: gpui(ir), wgpu: wgpu(ir) };
}
