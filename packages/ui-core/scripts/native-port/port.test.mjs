import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { capture, root, scan } from './source.mjs';
import { lower, polyline } from './selection.mjs';
import { typography, foundation } from './foundation.mjs';
import { icons } from './vectors.mjs';
import { emitLayouts } from './emit-layout.mjs';
import { lowerLayout } from './layout.mjs';
import { lowerAction } from './action.mjs';
import { compilePorts } from './compile.mjs';
import { outputFile } from './emit.mjs';
import { profiles } from './matrix.mjs';

const { modules } = scan();
const samples = capture(modules);
const { controls, outputs } = compilePorts(samples);
const kits = ['slint', 'gpui', 'wgpu'];
const control = (tag) => controls.find((c) => c.tag === tag);

test('foundations are typed and vector slots only use registered geometry', () => {
  const shared = foundation();
  assert.ok(shared.fast > 0 && shared.settle.length === 4);
  assert.ok(shared.themes.dark.focus.spread > 0);
  assert.notEqual(shared.themes.dark.thumb.hex, shared.themes.light.thumb.hex);
  assert.ok(control('gt-checkbox').md.caption.font > control('gt-checkbox').sm.caption.font);
  assert.equal(control('gt-switch').sm.caption, null);
  assert.throws(() => typography({ family: 'invalid";', font: 14, weight: 400 }), /unsafe/);
  assert.throws(() => typography({ family: 'Demo', font: 14, weight: 0 }), /weight/);
  assert.deepEqual(polyline({ d: 'M3 7H10V11', view: 16, stroke: 2 }).points, [
    [3, 7],
    [10, 7],
    [10, 11],
  ]);
  assert.throws(() => polyline({ d: 'M3 7V70', view: 16, stroke: 2 }), /viewBox/);
  for (const kit of kits)
    for (const id of Object.keys(icons))
      assert.ok(outputs[outputFile(kit, 'vectors')].includes(JSON.stringify(id)));
});

test('generated outputs retain bounded motion transitions and reduced-motion gates', () => {
  for (const kit of kits) {
    const foundation = outputs[outputFile(kit, 'foundation')];
    assert.ok(
      kit === 'slint' ? foundation.includes('press-time') : foundation.includes('PRESS_MS')
    );
    const selection = outputs[outputFile(kit, 'selection')];
    const action = outputs[outputFile(kit, 'action')];
    assert.match(selection, /press_progress|animate width/);
    assert.ok(kit === 'slint' ? action.includes('ActionRow') : action.includes('press_progress'));
    assert.match(action + selection, /reduced_motion|reduced-motion/);
  }
});

test('composition IR preserves TSX structure and compiles one shared tree template', () => {
  const card = control('gt-card');
  const toolbar = control('gt-toolbar');
  const panel = control('gt-panel-header');
  assert.deepEqual(card.dependencies, []);
  assert.deepEqual(toolbar.dependencies, ['gt-button']);
  assert.deepEqual(panel.dependencies, ['gt-button']);
  assert.equal(card.root.kind, 'group');
  assert.deepEqual(
    card.root.children.map((node) => node.part),
    ['header', 'body', 'footer']
  );
  assert.equal(toolbar.root.kind, 'group');
  assert.ok(toolbar.root.children.some((node) => node.kind === 'buttons'));
  assert.equal(panel.root.kind, 'group');
  assert.ok(panel.root.children.some((node) => node.kind === 'buttons'));
  const tree = 'native_apps/crates/native-ui-contract/src/gallery/tree/templates.rs';
  assert.match(outputs[tree], /pub fn supports/);
  assert.match(outputs[tree], /card/);
  assert.match(outputs[tree], /toolbar/);
  assert.match(outputs[tree], /panel-header/);
});

test('composition rules reject a changed source structure instead of guessing', () => {
  const rows = samples.filter((s) => s.tag === 'gt-toolbar');
  const copy = structuredClone(rows);
  copy[0].composition.template.children[0].part = 'wrong-part';
  assert.throws(
    () => compilePorts([...samples.filter((s) => s.tag !== 'gt-toolbar'), ...copy]),
    /inconsistent TSX|part/
  );
});

test('Web slots and interaction modes map to reusable rows and path marks', () => {
  const button = control('gt-button'),
    icon = control('gt-icon-button'),
    check = control('gt-checkbox');
  assert.deepEqual([button.defaultVariant, icon.defaultVariant], ['secondary', 'ghost']);
  assert.equal(button.metrics.md.fixed, 0);
  assert.ok(icon.metrics.lg.fixed > icon.metrics.sm.fixed);
  assert.ok(button.suffix && button.block && !icon.suffix && icon.circle);
  assert.notDeepEqual(check.paths.checked.points, check.paths.mixed.points);
  const mixed = samples.filter((s) => s.indeterminate && !s.disabled);
  assert.ok(mixed.length > 0);
  for (const row of mixed)
    assert.deepEqual(row.events, [{ checked: !row.checked, indeterminate: false }]);
});

test('nested flex columns wrap hints, elide labels and never shrink the switch', () => {
  const tag = 'gt-setting-row';
  const ir = control(tag);
  assert.equal(ir.control, 'gt-switch');
  const resized = { ...ir, extent: { ...ir.extent, width: ir.extent.width + 1 } };
  assert.throws(() => emitLayouts([resized], controls), /nested control size/);
  assert.equal(ir.row.direction, 'row');
  assert.equal(ir.column.direction, 'column');
  assert.ok(ir.column.grow && ir.column.shrink && ir.label.ellipsis);
  const rows = samples.filter((s) => s.tag === tag);
  const narrow = rows.find(
    (s) => s.available === 240 && s.tree.children[0].children[0].overflowing && s.content.hint
  );
  assert.ok(narrow.tree.box.height > ir.row.minHeight);
  assert.ok(rows.some((s) => s.content.value === 0 && s.tree.children[1].part === 'value'));
  for (const { tree, available, checked, events } of rows) {
    const slot = tree.children.at(-1).box;
    assert.equal(slot.width, control('gt-switch').md.width);
    assert.equal(slot.x + slot.width + ir.row.padding[1], available);
    assert.deepEqual(events, [{ checked: !checked }]);
  }
  for (const [mutate, reason] of [
    [(s) => (s.tree.children[0].grow = 0), /flexible column/],
    [(s) => (s.tree.children[0].children[0].box.width += 2), /column stretch/],
    [(s) => (s.tree.children[0].gap = Infinity), /flex metric/],
    [(s) => (s.tree.children.at(-1).tag = 'gt-radio'), /unbound nested control/],
    [(s) => (s.events.length = 0), /nested switch change/],
    [(s) => (s.tree.direction = 'row-reverse'), /direction/],
  ]) {
    const copy = structuredClone(rows);
    mutate(copy[0]);
    assert.throws(() => lowerLayout(tag, copy), reason);
  }
});

test('trusted assets also generate the browser icon registry', () => {
  const file = 'packages/ui-core/scripts/native-port/vectors.mjs';
  assert.equal(
    fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n'),
    outputs[file]
  );
});

test('independent in-memory CSS edits reach all three kits, leaving unrelated outputs alone', () => {
  const width = control('gt-switch').sm.width + 7;
  const stroke = control('gt-checkbox').paths.checked.stroke + 1;
  const gap = control('gt-button').metrics.md.gap + 3;
  const icon = control('gt-icon-button').metrics.sm.fixed + 4;
  const edits = [
    ['gt-switch', `:host([size='sm']) button { width: ${width}px; }`, (s) => s.sm.width, width],
    [
      'gt-setting-row',
      '.ui-setting-row { gap: 13px; padding: 2px 3px; align-items: flex-end; } .ui-setting-row__main { gap: 5px; }',
      (s) => s.column.gap,
      5,
    ],
    ['gt-radio', `label { gap: 11px; }`, (s) => s.md.caption.gap, 11],
    [
      'gt-checkbox',
      `.icon path { stroke-width: ${stroke}px; }`,
      (s) => s.paths.mixed.stroke,
      stroke,
    ],
    ['gt-button', `button { gap: ${gap}px; font-weight:500; }`, (s) => s.metrics.md.gap, gap],
    [
      'gt-icon-button',
      `:host([size='sm']) { --gt-icon-button-size: ${icon}px; }`,
      (s) => s.metrics.sm.fixed,
      icon,
    ],
  ];
  const changed = capture(
    new Map(
      edits.map(([tag, style]) => {
        const source = modules.get(tag);
        return [tag, { ...source, style: source.style + '\n' + style }];
      })
    )
  );
  for (const [tag, , get, expected] of edits) {
    const update = compilePorts([
      ...samples.filter((s) => s.tag !== tag),
      ...changed.filter((s) => s.tag === tag),
    ]);
    assert.equal(get(update.controls.find((s) => s.tag === tag)), expected);
    if (tag === 'gt-button')
      assert.equal(update.controls.find((c) => c.tag === tag).metrics.sm.weight, 500);
    const diff = Object.keys(outputs).filter((path) => outputs[path] !== update.outputs[path]);
    const expectedFiles = kits.map((k) => outputFile(k, profiles[tag].family));
    if (tag === 'gt-button')
      expectedFiles.push('native_apps/crates/native-ui-contract/src/gallery/tree/templates.rs');
    assert.deepEqual(diff.sort(), expectedFiles.sort(), tag);
  }
});

test('a curved checkbox mark reuses the validated slot path pipeline for every kit', () => {
  const tag = 'gt-checkbox';
  const source = modules.get(tag);
  const curve = 'M2.5 7q3 6 6 0L11.5 4';
  const code = source.code.replace('M2.5 7L5.5 10L11.5 4', curve);
  assert.notEqual(code, source.code);
  const rows = capture(new Map([[tag, { ...source, code }]]));
  const result = compilePorts([...samples.filter((s) => s.tag !== tag), ...rows]);
  const geometry = result.controls.find((c) => c.tag === tag).paths.checked;
  assert.ok(geometry.points.length > 3);
  assert.deepEqual(geometry.points.at(-1), [11.5, 4]);

  test('shared composition template is checked in and current', () => {
    const file = path.join(
      root,
      'native_apps/crates/native-ui-contract/src/gallery/tree/templates.rs'
    );
    assert.equal(
      fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'),
      outputs['native_apps/crates/native-ui-contract/src/gallery/tree/templates.rs']
    );
  });

  for (const kit of kits) {
    const file = outputFile(kit, 'selection');
    assert.notEqual(result.outputs[file], outputs[file]);
    assert.ok(!result.outputs[file].includes(curve));
  }
});

test('unrepresentable SVG, slot order, duplicate states and disabled clicks are rejected', () => {
  const check = samples.filter((s) => s.tag === 'gt-checkbox');
  const unsupported = check.map((s) =>
    s.dot ? { ...s, dot: { ...s.dot, path: { ...s.dot.path, d: 'M2 2H4 M6 6V7' } } } : s
  );
  assert.throws(() => lower('gt-checkbox', unsupported), /unsupported SVG/);
  const rows = samples.filter((s) => s.tag === 'gt-button');
  const slots = structuredClone(rows);
  slots.find((s) => s.content.name === 'both').parts.reverse();
  assert.throws(() => lowerAction('gt-button', slots), /slot order/);
  assert.throws(() => lowerAction('gt-button', [rows[0], ...rows.slice(0, -1)]), /duplicate/);
  const bad = structuredClone(rows);
  bad.find((s) => s.disabled).events.push({ disabled: true });
  assert.throws(() => lowerAction('gt-button', bad), /click/);
});

test('incomplete states, unknown colors, invalid geometry and disabled events stop conversion', () => {
  const tag = 'gt-switch';
  const source = modules.get(tag);
  assert.throws(
    () => capture(new Map([[tag, { ...source, sizes: [...source.sizes, '"lg"'] }]])),
    /update the size matrix/
  );
  const rows = samples.filter((s) => s.tag === tag);
  assert.throws(() => lower(tag, rows.slice(1)), /incomplete state matrix/);
  const mutate = (fn) => {
    const copy = structuredClone(rows);
    fn(copy.find((s) => s.theme === 'light' && !s.disabled));
    lower(tag, copy);
  };
  assert.throws(
    () =>
      mutate((s) => {
        s.fill = [];
      }),
    /color role/
  );
  assert.throws(
    () =>
      mutate((s) => {
        s.dot.width += 1;
      }),
    /uncentered dot/
  );
  const bad = structuredClone(rows);
  bad.find((s) => s.disabled).events.push({ checked: true });
  assert.throws(() => lower(tag, bad), assert.AssertionError);
});

for (const kit of kits) {
  test(`${kit}: checked-in output is current and passes the kit's own tests`, () => {
    for (const family of ['selection', 'action', 'layout', 'foundation', 'vectors']) {
      const relative = outputFile(kit, family);
      const file = path.join(root, relative);
      assert.equal(
        fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'),
        outputs[relative],
        'Run pnpm run native-components:port'
      );
    }
    const result = spawnSync('cargo', ['test', '--locked', '--test', 'web_port'], {
      cwd: path.resolve(root, 'native_apps/crates', `native-ui-kit-${kit}`),
      windowsHide: true,
      stdio: 'inherit',
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0);
  });
}
