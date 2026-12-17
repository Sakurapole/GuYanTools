import assert from 'node:assert/strict';
import test from 'node:test';
import { scan, capture } from './source.mjs';
import { matrix, variants } from './matrix.mjs';
import { lowerAction } from './action.mjs';
import { lower } from './selection.mjs';
import { emitActions } from './emit-action.mjs';
import { rgba } from './foundation.mjs';
import { emit } from './emit.mjs';

// Intentionally independent of the checked-in gallery and the full port write step.
const actions = ['gt-button', 'gt-icon-button'];
const selections = ['gt-checkbox', 'gt-radio', 'gt-switch'];
const tags = [...actions, ...selections];
const { modules } = scan();
function measure(edits = {}) {
  return capture(
    new Map(
      tags.map((tag) => {
        const source = modules.get(tag);
        return [tag, { ...source, style: source.style + '\n' + (edits[tag] ?? '') }];
      })
    )
  );
}
function controls(rows) {
  return Object.fromEntries(
    tags.map((tag) => {
      const read = actions.includes(tag) ? lowerAction : lower;
      return [
        tag,
        read(
          tag,
          rows.filter((s) => s.tag === tag)
        ),
      ];
    })
  );
}
const samples = measure();
const original = controls(samples);

test('every original case has four independent pseudo states, including both themes and disabled', () => {
  for (const tag of tags) {
    const rows = samples.filter((s) => s.tag === tag);
    assert.equal(rows.length, matrix(tag).length);
    for (const sample of rows) {
      const { rest, hovered, pressed, hoveredPressed } = sample.interaction;
      assert.ok(rest && hovered && pressed && hoveredPressed);
      assert.deepEqual(rest.fill, sample.fill);
      assert.deepEqual(rest.stroke, sample.stroke);
      if (!sample.disabled) continue;
      assert.deepEqual(sample.events, []);
      for (const state of [hovered, pressed, hoveredPressed]) assert.deepEqual(state, rest);
    }
  }
});

test('action :hover, :active and persistent [active] are distinct across all variants', () => {
  for (const tag of actions) {
    const button = tag === 'gt-button';
    const hoverFill = {
      primary: 'primary-action-hover',
      secondary: button ? 'surface-muted' : 'overlay',
      ghost: 'overlay',
      danger: button ? 'danger-soft' : 'overlay',
    };
    for (const variant of variants) {
      const pair = original[tag].interaction[variant];
      for (const active of [false, true]) {
        const { rest, hovered, pressed, hoveredPressed } = pair[Number(active)];
        const { fill, stroke, ink } = rest;
        assert.deepEqual(original[tag].paint[variant][Number(active)], { fill, stroke, ink });
        assert.equal(hovered.fill, hoverFill[variant]);
        assert.equal(hovered.offsetY, active ? 0 : -1);
        assert.equal(rest.offsetY, 0);
        const scale = { contentScale: button ? 0.97 : 1, iconScale: button ? 1 : 0.9 };
        assert.deepEqual(pressed, { ...rest, ...scale });
        assert.deepEqual(hoveredPressed, { ...hovered, ...scale, offsetY: 0 });
        for (const theme of ['light', 'dark']) {
          const sample = samples.find(
            (s) =>
              s.tag === tag &&
              s.theme === theme &&
              s.variant === variant &&
              s.active === active &&
              !s.disabled
          );
          assert.ok(sample.interaction.hovered.fill.includes(hoverFill[variant]));
        }
      }
      assert.equal(
        pair[1].rest.fill,
        variant === 'primary' ? 'primary-action' : hoverFill[variant]
      );
      assert.equal(pair[1].rest.contentScale, 1);
      assert.equal(pair[1].rest.iconScale, 1);
    }
    assert.equal(original[tag].interaction.ghost[0].pressed.fill, 'transparent');
    assert.equal(original[tag].interaction.ghost[1].rest.fill, 'overlay');
  }
});

test('selection checks unchanged axes as well as hover borders, track and thumb scales', () => {
  for (const tag of selections) {
    for (const { rest, hovered, pressed, hoveredPressed } of original[tag].interaction) {
      if (tag === 'gt-switch') {
        assert.deepEqual(hovered, rest);
        assert.deepEqual(pressed, { ...rest, thumbScaleY: 0.9 });
        assert.deepEqual(hoveredPressed, pressed);
      } else {
        assert.deepEqual(pressed, rest);
        assert.deepEqual(hovered, { ...rest, stroke: 'primary', trackScale: 1.04 });
        assert.deepEqual(hoveredPressed, hovered);
      }
    }
  }
});

test('real CSSOM edits including nested motion and combined selectors reach all three emitters', () => {
  const changed = controls(
    measure({
      'gt-button': `:host([variant="primary"]:hover:active:not([disabled])) { background: var(--gt-color-danger); }
      :host(:hover:not(:active):not([disabled]):not([active])) { transform: translateY(-3px); }
      @media (prefers-reduced-motion: no-preference) { :host(:active:not([disabled])) button { scale: 0.83; } }`,
      'gt-icon-button': `:host(:active:not([disabled])) .icon { scale: 0.72; }`,
      'gt-radio': `:host(:not([disabled])) label:hover .mark { transform: scale(1.08); }`,
      'gt-checkbox': `:host(:not([disabled])) label:hover .box { transform: scale(1.06); }`,
      'gt-switch': `button:active:not(:disabled) span { scale: 1 0.81; }`,
    })
  );
  const primary = changed['gt-button'].interaction.primary[0];
  assert.equal(primary.hoveredPressed.fill, 'danger');
  assert.equal(primary.hovered.fill, 'primary-action-hover');
  assert.equal(primary.pressed.fill, 'primary-action');
  const action = emitActions(actions.map((tag) => changed[tag]));
  const selection = emit(selections.map((tag) => changed[tag]));
  for (const kit of ['gpui', 'wgpu', 'slint']) {
    for (const value of ['-3', '0.83', '0.72'])
      assert.ok(action[kit].includes(value), `${kit}: ${value}`);
    for (const value of ['1.08', '1.06', '0.81'])
      assert.ok(selection[kit].includes(value), `${kit}: ${value}`);
    for (const output of [action[kit], selection[kit]]) {
      assert.match(output, /hovered/);
      assert.match(output, /pressed/);
      if (kit !== 'slint') {
        assert.match(output, /!self.disabled && self.hovered/);
        assert.match(output, /!self.disabled && self.pressed/);
        for (const key of ['hovered', 'pressed', 'focused'])
          assert.ok(output.includes(`props["${key}"]`));
      }
    }
  }
  assert.match(
    action.slint,
    /root.effective-hovered \? \(root.effective-pressed \? UiTheme.danger : UiTheme.primary-action-hover/
  );
  assert.match(selection.slint, /root.hovered \|\| tap.native-hovered/);
  assert.match(selection.slint, /root.pressed \|\| tap.native-pressed/);
});

test('disabled leakage, incomplete observations and unrepresentable overrides stop lowering', () => {
  const bad = measure({
    'gt-icon-button': `:host([disabled]:hover) { background: var(--gt-color-danger); }`,
    'gt-checkbox': `:host([disabled]) label:active .box { border-color: var(--gt-color-danger); }`,
  });
  for (const tag of ['gt-icon-button', 'gt-checkbox']) {
    const read = actions.includes(tag) ? lowerAction : lower;
    assert.throws(
      () =>
        read(
          tag,
          bad.filter((s) => s.tag === tag)
        ),
      /disabled .* changed appearance/
    );
  }
  const button = structuredClone(samples.filter((s) => s.tag === 'gt-button'));
  delete button[0].interaction.hoveredPressed;
  assert.throws(() => lowerAction('gt-button', button), /missing interaction/);
  const toggle = structuredClone(samples.filter((s) => s.tag === 'gt-switch'));
  toggle.find((s) => !s.disabled && s.theme === 'dark').interaction.pressed.thumbScaleY = 0.5;
  assert.throws(() => lower('gt-switch', toggle), /theme-dependent thumbScaleY/);
});

test('layout can continue to consume the themed rgba helper', () => {
  for (const role of ['text-muted', 'border']) {
    assert.match(rgba(role, 'gpui'), /gpui::rgba/);
    assert.match(rgba(role, 'wgpu'), /ThemeMode::Dark.*Color\(/);
  }
});
