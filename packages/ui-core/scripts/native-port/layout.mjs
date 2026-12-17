import assert from 'node:assert/strict';
import { matrix, profiles } from './matrix.mjs';
import { typography } from './foundation.mjs';

const key = ({ theme, checked, bordered, available, content }) =>
  JSON.stringify([theme, checked, bordered, available, content]);
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.06, what + ': ' + a + ' vs ' + b);
function length(x) {
  assert.ok(Number.isFinite(x) && x >= 0 && x <= 4096, 'invalid flex metric');
  return x;
}

// Supported grammar: a horizontal box with one flexible column, optional
// intrinsic text and an intrinsic child control. Hidden slots consume no gap.
function validate(node, depth = 0) {
  assert.ok(node && depth < 3, 'invalid flex tree');
  const { box, padding, kind, children, direction, align, justify } = node;
  for (const n of [box.width, box.height, node.minHeight, ...padding]) length(n);
  assert.equal(padding.length, 4);
  if (depth) assert.ok(!node.minHeight && padding.every((x) => !x), 'unsupported inner inset');
  if (kind !== 'flex') return;
  const row = depth === 0;
  assert.equal(direction, row ? 'row' : 'column', 'unsupported flex direction');
  assert.ok(
    row ? ['center', 'flex-start', 'flex-end'].includes(align) : align === 'stretch',
    'unsupported cross alignment'
  );
  assert.ok(
    row ? ['space-between', 'flex-start'].includes(justify) : justify === 'flex-start',
    'unsupported justification'
  );
  const gap = length(node.gap);
  const [top, right, bottom, left] = padding;
  const h = box.height - top - bottom - length(node.border);
  const w = box.width - left - right;
  let cursor = row ? left : top;
  let tallest = 0;
  for (const child of children) {
    validate(child, depth + 1);
    const r = child.box;
    near(row ? r.x : r.y, cursor, 'flex spacing');
    cursor += (row ? r.width : r.height) + gap;
    if (row) {
      tallest = Math.max(tallest, r.height);
      const offset =
        align === 'center' ? (h - r.height) / 2 : align === 'flex-end' ? h - r.height : 0;
      near(r.y, top + offset, 'cross alignment');
    } else {
      near(r.x, left, 'column inset');
      near(r.width, w, 'column stretch');
    }
  }
  near(cursor - gap, row ? box.width - right : box.height - bottom, 'flex extent');
  if (row) near(h, Math.max(node.minHeight, tallest), 'automatic row height');
}

function text(node, part, role) {
  assert.ok(
    node.kind === 'text' && node.part === part && node.ink.includes(role),
    'unsupported text or color role: ' + part
  );
  const ellipsis = node.overflow === 'ellipsis';
  assert.ok(
    ellipsis
      ? node.clipped && node.whiteSpace === 'nowrap'
      : node.overflow === 'clip' && !node.clipped && node.whiteSpace === 'normal',
    'unsupported text overflow'
  );
  const lineHeight = length(node.lineHeight);
  assert.ok(lineHeight > 0);
  near(
    node.box.height / lineHeight,
    ellipsis ? 1 : Math.round(node.box.height / lineHeight),
    'text line height'
  );
  return { part, ...typography(node), ink: role, lineHeight, ellipsis };
}

export function lowerLayout(tag, samples) {
  const expected = matrix(tag);
  const rows = new Map(samples.map((s) => [key(s), s]));
  assert.equal(rows.size, samples.length, 'duplicate layout samples');
  assert.equal(rows.size, expected.length, 'incomplete layout samples');
  const result = { tag };
  function record(field, value) {
    if (Object.hasOwn(result, field))
      assert.deepEqual(value, result[field], 'inconsistent layout ' + field);
    else result[field] = value;
  }
  let truncated = false;
  for (const state of expected) {
    const sample = rows.get(key(state));
    assert.equal(sample?.tag, tag, 'missing layout state');
    const { tree: row, content, events } = sample;
    assert.deepEqual(events, [{ checked: !state.checked }], 'nested switch change');
    assert.ok(row.kind === 'flex' && row.part === 'base');
    near(row.box.x, 0, 'row offset');
    near(row.box.y, 0, 'row offset');
    near(row.box.width, state.available, 'available width');
    validate(row);
    const hasValue = content.value !== '';
    assert.deepEqual(
      row.children.map((c) => c.part),
      hasValue ? ['main', 'value', 'control'] : ['main', 'control'],
      'slot order'
    );
    const main = row.children[0],
      control = row.children.at(-1);
    assert.ok(
      main.kind === 'flex' &&
        !main.border &&
        main.minWidth === '0px' &&
        main.grow === 1 &&
        main.shrink === 1,
      'expected flexible column'
    );
    assert.deepEqual(
      main.children.map((c) => c.part),
      content.hint ? ['label', 'hint'] : ['label']
    );
    assert.ok(
      row.children.slice(1).every((c) => c.grow === 0 && c.shrink === 0),
      'expected fixed trailing items'
    );
    assert.ok(
      control.kind === 'control' && control.tag === profiles[tag].control && control.box.width > 0,
      'unbound nested control'
    );
    const flex = ({ direction, align, justify, gap, grow, shrink }) => ({
      direction,
      align,
      justify,
      gap,
      grow,
      shrink,
    });
    record('row', { ...flex(row), minHeight: row.minHeight, padding: row.padding });
    record('column', flex(main));
    record('control', control.tag);
    record('extent', { width: control.box.width, height: control.box.height });
    if (state.bordered) {
      assert.ok(row.border > 0 && row.stroke.includes('border'), 'unsupported row divider');
      record('border', row.border);
    } else assert.equal(row.border, 0);
    const [label, hint] = main.children;
    record('label', text(label, 'label', 'text'));
    assert.ok(result.label.ellipsis, 'expected elided label');
    truncated ||= label.overflowing;
    if (hint) record('hint', text(hint, 'hint', 'text-muted'));
    if (hasValue) record('value', text(row.children[1], 'value', 'text'));
  }
  assert.ok(
    truncated && result.hint && !result.hint.ellipsis && result.value && !result.value.ellipsis,
    'missing layout coverage'
  );
  return result;
}
