import assert from 'node:assert/strict';
import { matrix, profiles } from './matrix.mjs';
import { typography } from './foundation.mjs';
import { validateBindings } from './composition.mjs';

const number = (v) => assert.ok(Number.isFinite(v) && v >= 0 && v <= 8192, 'invalid tree metric');
const near = (x, y, label) => assert.ok(Math.abs(x - y) < 0.08, label + ': ' + x + ' vs ' + y);
const key = ({ composition, ...state }) => JSON.stringify(state);

// Infer a field only if a single public property explains all of its observed
// values. Refuse exceptions (including viewport or theme-specific geometry).
function rule(pairs, axes, name) {
  const values = pairs.map(([state, value]) => [state, JSON.stringify(value)]);
  if (values.every(([, v]) => v === values[0][1])) return pairs[0][1];
  for (const [prop, choices] of Object.entries(axes)) {
    const byValue = new Map();
    if (
      values.every(([state, v]) => {
        const id = state[prop];
        if (!byValue.has(id)) byValue.set(id, v);
        return byValue.get(id) === v;
      }) &&
      choices.every((id) => byValue.has(id))
    ) {
      return { prop, cases: choices.map((id) => [id, JSON.parse(byValue.get(id))]) };
    }
  }
  throw Error('Unexplained layout change: ' + name);
}

function validateStyle(s) {
  for (const k of ['row', 'wrap', 'autoStart']) assert.equal(typeof s[k], 'boolean');
  assert.ok(['normal', 'center', 'flex-start', 'flex-end'].includes(s.align), 'unsupported align');
  assert.ok(
    ['normal', 'center', 'flex-start', 'flex-end', 'space-between'].includes(s.justify),
    'unsupported justify'
  );
  assert.ok(['transparent', 'surface', 'surface-muted'].includes(s.fill), 'unsupported surface');
  assert.ok([0, 1, 2].includes(s.shadow), 'unsupported shadow');
  assert.equal(s.padding.length, 4);
  for (const n of [s.gap, s.grow, s.shrink, ...s.padding, s.before, s.after, s.radius, s.border])
    number(n);
}

export function lowerComposition(tag, samples, expected = matrix(tag), axes = profiles[tag].axes) {
  assert.match(tag, /^gt-[a-z][a-z0-9-]*$/);
  assert.ok(
    samples.length && samples.length === expected.length,
    tag + ': incomplete composition matrix'
  );
  const states = new Set(expected.map(key));
  const { template, bindings } = samples[0].composition;
  const dependencies = validateBindings(template, bindings, ['gt-button']);
  const observations = new Map();
  for (const row of samples) {
    assert.ok(
      row.tag === tag && states.delete(key(row)),
      tag + ': duplicate or unknown composition state'
    );
    assert.deepEqual(row.composition.template, template, 'inconsistent TSX');
    assert.deepEqual(row.composition.bindings, bindings, 'inconsistent slot map');
    const nodes = new Map(row.composition.nodes.map((n) => [n.path, n]));
    assert.equal(nodes.size, row.composition.nodes.length, 'duplicate tree node');
    const visit = (ast, path) => {
      const slot = ast.children.find((c) => c.tag === 'slot');
      const binding = slot ? bindings[slot.slot] : ast.kind === 'button' ? ast : null;
      const items = binding?.repeat
        ? row.content[binding.field]
            .map((item, index) => ({ ...item, index }))
            .filter(
              (item) => (item.slot ?? (item.index ? 'trailing' : 'leading')) === binding.position
            )
        : null;
      const absent =
        (ast.when && !row.content[ast.when]) ||
        (ast.hidden && (items ? !items.length : !row.content[binding?.field]));
      if (absent) return;
      const node = nodes.get(path);
      assert.ok(node, tag + ': missing ' + path);
      nodes.delete(path);
      validateStyle(node.style);
      for (const v of Object.values(node.box)) number(v);
      if (path === '0') {
        near(node.box.width, row.available, 'tree extent');
        near(node.box.x, 0, 'tree origin');
        near(node.box.y, 0, 'tree origin');
      }
      if (binding?.kind === 'button') {
        const buttons = items ?? [{ label: row.content[binding.field], index: 0, disabled: false }];
        assert.equal(node.buttons.length, buttons.length, 'incorrect slot count');
        for (const [i, b] of node.buttons.entries()) {
          const target = buttons[i];
          assert.deepEqual(
            [b.label, b.index, b.disabled],
            [target.label, target.index, !!target.disabled],
            'incorrect button mapping'
          );
          assert.ok(b.box.width > 0 && b.box.height > 0, 'empty button');
          if (i > 0) {
            const prev = node.buttons[i - 1].box;
            near(b.box.x - prev.x - prev.width, node.style.gap, 'button spacing');
          }
        }
      } else if (ast.text || binding?.kind === 'text') {
        typography(node.text);
        number(node.text.line);
        assert.ok(
          node.text.line > 0 && ['text', 'text-muted'].includes(node.text.ink),
          'unsupported text'
        );
      } else ast.children.forEach((child, i) => visit(child, path + '.' + i));
      if (!observations.has(path)) observations.set(path, []);
      observations.get(path).push([row, node]);
    };
    visit(template, '0');
    assert.equal(nodes.size, 0, 'unexpected visible nodes');
  }
  function link(ast, path) {
    const pairs = observations.get(path);
    assert.ok(pairs, tag + ': no visible sample for ' + path);
    const style = Object.fromEntries(
      Object.keys(pairs[0][1].style).map((k) => [
        k,
        rule(
          pairs.map(([row, n]) => [row, n.style[k]]),
          axes,
          path + '.' + k
        ),
      ])
    );
    const slot = ast.children.find((c) => c.tag === 'slot');
    const binding = slot ? bindings[slot.slot] : ast.kind === 'button' ? ast : null;
    const optional = !!ast.hidden || !!ast.when;
    const base = { part: ast.part, style, optional };
    if (ast.when) assert.equal(ast.when, ast.text ?? binding?.field, 'unsupported condition');
    if (ast.hidden) assert.ok(slot && ast.hidden.not, 'unsupported hidden dependency');
    if (binding?.kind === 'button') {
      if (!slot)
        assert.ok(
          ast.attrs?.size === 'sm' &&
            (ast.attrs.variant ?? 'secondary') === 'secondary' &&
            Object.keys(ast.attrs).every((k) => ['size', 'variant'].includes(k)),
          'unsupported inline action'
        );
      return { ...base, kind: 'buttons', field: binding.field, position: binding.position };
    }
    if (ast.text || binding) {
      const text = pairs[0][1].text;
      for (const [, node] of pairs) assert.deepEqual(node.text, text, 'inconsistent typography');
      return { ...base, kind: 'text', field: ast.text ?? binding.field, text };
    }
    assert.ok(!optional && ast.children.length, 'unsupported container');
    return {
      ...base,
      kind: 'group',
      children: ast.children.map((c, i) => link(c, path + '.' + i)),
    };
  }
  return { tag, dependencies, template, bindings, root: link(template, '0') };
}
