import assert from 'node:assert/strict';
import { header } from './emit.mjs';
import { rustNumber as num, typography } from './foundation.mjs';

const align = {
  normal: 'Start',
  'flex-start': 'Start',
  center: 'Center',
  'flex-end': 'End',
  'space-between': 'Between',
};
const inks = {
  transparent: 'None',
  surface: 'Surface',
  'surface-muted': 'MutedSurface',
  text: 'Text',
  'text-muted': 'Muted',
};
function font(style) {
  const { family, font, weight } = typography(style);
  return (
    'Font{family:' +
    JSON.stringify(family) +
    ',size:' +
    num(font) +
    ',weight:' +
    weight +
    ',ink:Ink::' +
    inks[style.ink] +
    '}'
  );
}
function expression(value, format) {
  if (!value?.cases) return format(value);
  const { prop, cases } = value;
  const field = JSON.stringify(prop);
  const fallback = format(cases[0][1]);
  if (typeof cases[0][0] === 'boolean')
    return (
      'if p[' + field + ']==' + cases[1][0] + '{' + format(cases[1][1]) + '}else{' + fallback + '}'
    );
  return (
    'match string(p,' +
    field +
    '){' +
    cases
      .slice(1)
      .map(([id, v]) => JSON.stringify(id) + '=>' + format(v) + ',')
      .join('') +
    '_=>' +
    fallback +
    '}'
  );
}
function style(attributes) {
  const result = [];
  for (const [key, value] of Object.entries(attributes)) {
    const render = (v) => {
      if (key === 'padding') return '[' + v.map(num).join(',') + ']';
      if (key === 'align' || key === 'justify') return 'Align::' + align[v];
      if (key === 'fill') return 'Ink::' + inks[v];
      if (typeof v === 'boolean' || key === 'shadow') return String(v);
      return num(v);
    };
    const rule = expression(value, render);
    if (['false', '0.0', '0', 'Align::Start', 'Ink::None', '[0.0,0.0,0.0,0.0]'].includes(rule))
      continue;
    result.push((key === 'autoStart' ? 'auto_start' : key) + ':' + rule);
  }
  return result.length ? 'Style{' + result.join(',') + ',..Style::default()}' : 'Style::default()';
}
// Recursive code generation has no per-tag branches. Text, optional groups and
// repeated slots retain their bindings; the runtime resolves current values.
function emitNode(node) {
  const spec = style(node.style);
  const field = JSON.stringify(node.field);
  if (node.kind === 'text')
    return (
      'Node::text(' +
      [spec, 'p', field, font(node.text), num(node.text.line), node.optional].join(',') +
      ')'
    );
  if (node.kind === 'buttons')
    return (
      'Node::buttons(' +
      [
        spec,
        'p',
        field,
        node.position ? 'Some(' + JSON.stringify(node.position) + ')' : 'None',
        node.optional,
      ].join(',') +
      ')'
    );
  assert.equal(node.kind, 'group');
  return 'Some(Node::group(' + spec + ',vec![' + node.children.map(emitNode).join(',') + ']))';
}
export function emitTree(trees, button) {
  const ids = trees.map((c) => JSON.stringify(c.tag.slice(3)));
  const dimensions = [
    font({ ...button, ink: 'text' }),
    num(2 * (button.padding + 1)),
    num(button.labelHeight),
  ];
  return (
    header +
    'use super::*;\n' +
    'pub(super) const BUTTON:(Font,f32,f32)=(' +
    dimensions.join(',') +
    ');\n' +
    'pub fn supports(kind:&str)->bool{matches!(kind,' +
    ids.join('|') +
    ')}\n' +
    'pub(super) fn template(kind:&str,p:&Value)->Option<Node>{match kind{' +
    trees.map((c, i) => ids[i] + '=>' + emitNode(c.root) + ',').join('\n') +
    '_=>None}}\n'
  );
}
