import assert from 'node:assert/strict';
import { pointerStates } from './interaction-browser.mjs';

const states = Object.keys(pointerStates);

// Preserve both axes: :active without :hover (e.g. keyboard) can have a different
// paint from a pointer-down inside the control. Neither implies the [active] prop.
export function lowerInteraction(light, dark, role) {
  const action = light.variant !== undefined;
  const motion = action
    ? { offsetY: 0, contentScale: 1, iconScale: 1 }
    : { trackScale: 1, thumbScaleY: 1 };
  const table = {};
  for (const key of states) {
    const a = light.interaction?.[key];
    const b = dark.interaction?.[key];
    const where = `${light.tag}/${light.variant ?? light.checked}/${key}`;
    assert.ok(a && b, `${where}: missing interaction`);
    const paint = (field) => {
      assert.ok(Array.isArray(a[field]) && Array.isArray(b[field]), `${where}: missing ${field}`);
      return role(a[field], b[field], `${where}/${field}`);
    };
    const visual = { fill: paint('fill'), stroke: light.border ? paint('stroke') : null };
    if (action) visual.ink = paint('ink');
    for (const [field, initial] of Object.entries(motion)) {
      const value = a[field];
      assert.ok(
        Number.isFinite(value) && (field === 'offsetY' || value > 0),
        `${where}: invalid ${field}`
      );
      assert.equal(value, b[field], `${where}: theme-dependent ${field}`);
      if (key === 'rest') assert.equal(value, initial, `${where}: unsupported initial ${field}`);
      visual[field] = value;
    }
    table[key] = visual;
  }
  return table;
}

// Validate all size, slot, checked/mixed and disabled rows, not just the pair used
// for token inference. Disabled must keep its own resting paint, including [active].
export function validateInteraction(sample, table, where) {
  for (const key of states) {
    const actual = sample.interaction?.[key];
    assert.ok(actual, `${where}: missing interaction ${key}`);
    if (sample.disabled)
      assert.deepEqual(
        actual,
        sample.interaction.rest,
        `${where}: disabled ${key} changed appearance`
      );
    for (const [field, expected] of Object.entries(table[sample.disabled ? 'rest' : key])) {
      const message = `${where}/${key}: unsupported ${field} override`;
      if (typeof expected === 'string') {
        assert.ok(actual[field]?.includes(expected), message);
        if (key === 'rest') assert.ok(sample[field]?.includes(expected), message);
      } else assert.equal(actual[field], expected, message);
    }
  }
}

// Collapse equal branches before emitting either language. The pair is indexed
// by persistent state (active or checked), independently of the two pointer flags.
export function interactionRule(kit, pair, persistent, read) {
  const slint = kit === 'slint';
  const choose = (condition, yes, no) => {
    if (yes === no) return yes;
    return slint ? `(${condition} ? ${yes} : ${no})` : `if ${condition} { ${yes} } else { ${no} }`;
  };
  const value = (key) => choose(persistent, read(pair[1][key]), read(pair[0][key]));
  const press = (yes, no) =>
    choose(
      slint ? 'root.effective-pressed' : '!self.disabled && self.pressed',
      value(yes),
      value(no)
    );
  return choose(
    slint ? 'root.effective-hovered' : '!self.disabled && self.hovered',
    press('hoveredPressed', 'hovered'),
    press('pressed', 'rest')
  );
}
