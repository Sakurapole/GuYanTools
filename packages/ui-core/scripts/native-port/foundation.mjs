import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { base, themes } = JSON.parse(
  readFileSync(new URL('../../tokens/tokens.json', import.meta.url), 'utf8')
);

// Some kit palettes only expose a subset of the shared RGBA tokens. Resolve missing
// roles from the same token source, never from a kit-specific fallback color.
export function rgba(role, kit) {
  const parse = (mode) => {
    const text = themes[mode][`color-${role}`];
    const match = /^rgba\(([^)]+)\)$/.exec(text);
    assert.ok(match, `unsupported ${mode} RGBA token: ${role}`);
    const channels = match[1].split(',').map(Number);
    assert.equal(channels.length, 4, 'expected four RGBA components');
    const [r, g, b, a] = channels;
    assert.ok(
      [r, g, b].every((n) => Number.isInteger(n) && n >= 0 && n <= 255) && a >= 0 && a <= 1
    );
    if (kit === 'gpui')
      return `gpui::rgba(0x${[r, g, b, Math.round(a * 255)].map((v) => v.toString(16).padStart(2, '0')).join('')})`;
    return `Color(${[r, g, b].map((n) => `${rustNumber(n)} / 255.0`).join(', ')}, ${rustNumber(a)})`;
  };
  return `if mode == ThemeMode::Dark { ${parse('dark')} } else { ${parse('light')} }`;
}

export function typography({ family, font, weight }) {
  // Family names are emitted as Rust/Slint literals. Restrict the accepted CSS subset.
  assert.ok(
    typeof family === 'string' && /^[\p{L}\p{N} _.-]{1,96}$/u.test(family),
    'unsafe font family'
  );
  assert.ok(Number.isFinite(font) && font > 0 && font <= 256, 'invalid font size');
  assert.ok(Number.isInteger(weight) && weight >= 100 && weight <= 900, 'unsupported font weight');
  return { family, font, weight };
}

function shadow(source) {
  const match =
    /^(-?[\d.]+)(?:px)? (-?[\d.]+)(?:px)? ([\d.]+)(?:px)?(?: ([\d.]+)px)? rgba\(([^)]+)\)$/.exec(
      source
    );
  assert.ok(match, `unsupported shadow: ${source}`);
  const [x, y, blur, spread] = [match[1], match[2], match[3], match[4] ?? 0].map(Number);
  const channels = match[5].split(',').map(Number);
  const [r, g, b, a] = channels;
  assert.ok(
    [x, y, blur, spread].every(Number.isFinite) &&
      channels.length === 4 &&
      [r, g, b].every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
      a >= 0 &&
      a <= 1,
    'invalid shadow'
  );
  const hex = [r, g, b, Math.round(a * 255)].map((n) => n.toString(16).padStart(2, '0')).join('');
  return { x, y, blur, spread, hex };
}

export function foundation() {
  const byTheme = Object.fromEntries(
    Object.entries(themes).map(([key, tokens]) => [
      key,
      {
        focus: shadow(tokens['focus-ring']),
        thumb: shadow(tokens['shadow-sm']),
      },
    ])
  );
  for (const { focus, thumb } of Object.values(byTheme)) {
    assert.ok(
      !focus.blur && !focus.x && !focus.y && focus.spread > 0,
      'expected a spread-only focus ring'
    );
    assert.ok(!thumb.spread, 'expected a drop shadow without spread');
  }
  const duration = (key) => {
    const m = /^(\d+)ms$/.exec(base[key]);
    assert.ok(m && Number(m[1]) <= 5000, `invalid duration: ${key}`);
    return Number(m[1]);
  };
  const curve = /^cubic-bezier\(([^)]+)\)$/.exec(base['motion-settle'])?.[1].split(',').map(Number);
  assert.ok(
    curve?.length === 4 && curve.every((n) => n >= 0 && n <= 1),
    'unsupported motion curve'
  );
  return {
    themes: byTheme,
    fast: duration('motion-fast'),
    press: duration('motion-press'),
    settle: curve,
  };
}

export const rustNumber = (n) => (Number.isInteger(n) ? `${n}.0` : String(n));

export function emitFoundation(shared, header) {
  const {
    themes: { light, dark },
    fast,
    press,
    settle,
  } = shared;
  const choose = (a, b) => (a === b ? a : `UiTheme.dark ? ${b} : ${a}`);
  const value = (key, field) => choose(`${light[key][field]}px`, `${dark[key][field]}px`);
  const shade = (key) => choose('#' + light[key].hex, '#' + dark[key].hex);
  const shadow = (s, gpui) =>
    gpui
      ? `BoxShadow{color:gpui::rgba(0x${s.hex}).into(),offset:point(px(${rustNumber(s.x)}),px(${rustNumber(s.y)})),blur_radius:px(${rustNumber(s.blur)}),spread_radius:px(${rustNumber(s.spread)})}`
      : `Shadow{x:${rustNumber(s.x)},y:${rustNumber(s.y)},blur:${rustNumber(s.blur)},spread:${rustNumber(s.spread)},color:Color(${s.hex
          .match(/../g)
          .map((b) => `${parseInt(b, 16)}.0/255.0`)
          .join(',')})}`;
  const rust = (gpui) => `${header}${
    gpui
      ? 'use gpui::{BoxShadow,point,px};use super::kit::ThemeMode;'
      : `use guyantools_native_ui_kit_wgpu::{Color,ThemeMode};
pub struct Shadow{pub x:f32,pub y:f32,pub blur:f32,pub spread:f32,pub color:Color}`
  }
${['focus', 'thumb'].map((key) => `pub fn ${key}(mode:ThemeMode)->${gpui ? 'BoxShadow' : 'Shadow'}{match mode{ThemeMode::Light=>${shadow(light[key], gpui)},ThemeMode::Dark=>${shadow(dark[key], gpui)}}}`).join('\n')}
pub const SWITCH_MS:u64=${fast};
#[allow(dead_code)]
pub const PRESS_MS:u64=${press};
pub const SETTLE:[f32;4]=[${settle.map(rustNumber).join(',')}];
`;
  return {
    gpui: rust(true),
    wgpu: rust(false),
    slint: `${header}import {UiTheme} from "../../ui/base.slint";
export global PortStyle {
    out property <length> focus-width: ${value('focus', 'spread')};
    out property <color> focus-color: ${shade('focus')};
    out property <color> thumb-color: ${shade('thumb')};
    out property <length> thumb-blur: ${value('thumb', 'blur')};
    out property <length> thumb-x: ${value('thumb', 'x')};
    out property <length> thumb-y: ${value('thumb', 'y')};
    out property <duration> switch-time: UiTheme.reduced-motion ? 0ms : ${fast}ms;
    out property <duration> press-time: UiTheme.reduced-motion ? 0ms : ${press}ms;
    out property <easing> settle: cubic-bezier(${settle.join(', ')});
}
export component FocusRing inherits Rectangle {
    in property <length> radius;
    in property <length> target-width;
    in property <length> target-height;
    x: -PortStyle.focus-width; y: self.x;
    width: target-width + 2 * PortStyle.focus-width;
    height: target-height + 2 * PortStyle.focus-width;
    border-width: PortStyle.focus-width;
    border-color: PortStyle.focus-color;
    border-radius: radius + PortStyle.focus-width;
}
`,
  };
}

// The label belongs to the controlled Gallery row, not to the interactive mark.
export function captionRules(controls, kit) {
  const captions = controls.filter((c) => c.md.caption);
  const rows = captions.flatMap((c) =>
    ['sm', 'md'].map((size) => {
      const { font, weight, family, gap } = c[size].caption;
      return {
        kind: c.tag.slice(3),
        small: size === 'sm',
        font,
        weight,
        family,
        gap,
        opacity: c.disabledOpacity,
      };
    })
  );
  if (kit === 'slint') {
    const value = (key, format) =>
      rows.reduceRight((fallback, r) => {
        const literal = format(r[key]);
        if (!fallback || literal === fallback) return literal;
        return `root.kind == "${r.kind}" && root.small == ${r.small} ? ${literal} : ${fallback}`;
      }, '');
    return `export component SelectionLabel inherits Text {
    in property <string> kind;
    in property <bool> small;
    in property <bool> disabled;
    out property <length> gap: ${value('gap', (n) => n + 'px')};
    font-family: ${value('family', JSON.stringify)};
    font-size: ${value('font', (n) => n + 'px')};
    font-weight: ${value('weight', String)};
    opacity: disabled ? ${value('opacity', String)} : 1;
    color: UiTheme.text;
    vertical-alignment: center;
}`;
  }
  return `pub struct Caption {
    pub family:&'static str, pub size:f32, pub weight:u16, pub gap:f32, pub opacity:f32,
}
impl Selection {
    pub fn caption(&self,kind:&str)->Option<Caption> {
        match (kind,self.small) {
            ${rows.map((r) => `("${r.kind}",${r.small})=>Some(Caption{family:${JSON.stringify(r.family)},size:${rustNumber(r.font)},weight:${r.weight},gap:${rustNumber(r.gap)},opacity:if self.disabled{${rustNumber(r.opacity)}}else{1.0}}),`).join('\n')}
            _=>None
        }
    }
}`;
}
