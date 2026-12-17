import assert from 'node:assert/strict';
import { profiles } from './matrix.mjs';
import { typography } from './foundation.mjs';
import { lowerPath } from './vector-path.mjs';
import { lowerInteraction, validateInteraction } from './interaction.mjs';

// Checkbox keeps a single stroked contour. Curves use the same bounded
// subdivision as registered slot icons, never raw user-supplied path markup.
export function polyline({ d, view, stroke }) {
  const { paths } = lowerPath({ d, view, stroke });
  assert.equal(paths.length, 1, 'unsupported SVG: expected a single contour');
  const [{ points, closed }] = paths;
  if (closed && (points.at(-1)[0] !== points[0][0] || points.at(-1)[1] !== points[0][1]))
    points.push(points[0]);
  return { points, view, stroke };
}

export function lower(tag, samples) {
  const mixed = profiles[tag].mixed;
  assert.equal(samples.length, mixed ? 32 : 16, `${tag}: incomplete state matrix`);
  assert.ok(
    samples.every((s) => s.tag === tag),
    `${tag}: mixed components`
  );
  function state(size, checked, indeterminate = false) {
    const find = (theme, disabled) => {
      const s = samples.find(
        (item) =>
          item.theme === theme &&
          item.size === size &&
          item.checked === checked &&
          item.indeterminate === indeterminate &&
          item.disabled === disabled
      );
      assert.ok(s, `${tag}: missing ${size}/${theme}/${checked}/${disabled}`);
      return s;
    };
    const light = find('light', false);
    const dark = find('dark', false);
    const role = (a, b) => {
      const matches = a.filter((key) => b.includes(key));
      assert.equal(matches.length, 1, `${tag}: unknown or ambiguous color role`);
      assert.ok(
        [
          'white',
          'surface',
          'border',
          'primary',
          'primary-action',
          'primary-action-hover',
          'surface-muted',
          'text',
          'danger',
        ].includes(matches[0]),
        `${tag}: unsupported selection color ${matches[0]}`
      );
      return matches[0];
    };
    const { width, height, border, dot, after, events, radius } = light;
    const caption = light.caption;
    if (caption) {
      typography(caption);
      assert.ok(Number.isFinite(caption.gap) && caption.gap >= 0, `${tag}: invalid label spacing`);
    }
    const disabledOpacity = find('light', true).opacity;
    assert.ok(
      width >= height && height > 0 && [0, 1].includes(border),
      `${tag}: unsupported track`
    );
    assert.ok(disabledOpacity > 0 && disabledOpacity <= 1, `${tag}: invalid disabled opacity`);
    assert.ok(radius >= 0 && radius <= height / 2, `${tag}: unsupported radius`);
    assert.equal(Boolean(dot), Boolean(dark.dot), `${tag}: theme-specific visibility`);
    assert.equal(border, dark.border, `${tag}: theme-specific border`);
    const fill = role(light.fill, dark.fill);
    const stroke = border ? role(light.stroke, dark.stroke) : null;
    const ink = dot ? role(dot.fill, dark.dot.fill) : null;
    const interaction = lowerInteraction(light, dark, role);
    if (dot) {
      assert.ok(
        dot.width === dot.height && dot.y * 2 + dot.height === height,
        `${tag}: uncentered dot`
      );
      assert.ok(
        dot.width > 0 && dot.y >= border && dot.x >= border && dot.x + dot.width <= width - border,
        `${tag}: dot outside track`
      );
    }
    for (const s of [light, dark, find('light', true), find('dark', true)]) {
      assert.deepEqual(s.caption, caption, `${tag}: state-dependent label style`);
      assert.deepEqual([s.width, s.height, s.border, s.radius], [width, height, border, radius]);
      assert.equal(s.opacity, s.disabled ? disabledOpacity : 1);
      assert.ok(s.fill.includes(fill) && (!border || s.stroke.includes(stroke)));
      validateInteraction(s, interaction, `${tag}/${s.theme}/${size}/${checked}/${indeterminate}`);
      if (!dot) assert.equal(s.dot, null);
      else {
        assert.ok(s.dot, `${tag}: disabled state hides the dot`);
        assert.deepEqual(
          { ...s.dot, fill: dot.fill },
          dot,
          `${tag}: unsupported state-dependent geometry`
        );
        assert.ok(s.dot.fill.includes(ink));
      }
      assert.equal(s.after, s.disabled ? checked : after);
      if (mixed) {
        assert.equal(
          s.afterMixed,
          s.disabled && indeterminate,
          `${tag}: click must clear indeterminate`
        );
        assert.equal(s.after, s.disabled ? checked : !checked);
        assert.deepEqual(s.events, s.disabled ? [] : [{ checked: !checked, indeterminate: false }]);
      }
      assert.deepEqual(s.events, s.disabled ? [] : events);
    }
    return {
      width,
      height,
      radius,
      fill,
      stroke,
      ink,
      dot,
      disabledOpacity,
      interaction,
      after,
      events,
      caption,
    };
  }

  function variant(size) {
    const off = state(size, false);
    const on = state(size, true);
    assert.deepEqual(off.caption, on.caption);
    assert.deepEqual(
      [off.width, off.height, off.radius, off.disabledOpacity],
      [on.width, on.height, on.radius, on.disabledOpacity]
    );
    assert.ok(on.dot && (!off.dot || (off.dot.width === on.dot.width && off.ink === on.ink)));
    assert.equal(Boolean(off.stroke), Boolean(on.stroke));
    // Distinguish toggle and select by real clicks, including a second click on a selected radio.
    assert.equal(off.after, true);
    let paths;
    if (mixed) {
      assert.equal(off.dot, null);
      const dash = state(size, false, true);
      for (const s of [dash, state(size, true, true)]) {
        assert.deepEqual(s.caption, on.caption);
        assert.deepEqual(
          s.interaction,
          on.interaction,
          `${tag}: mixed interaction must match checked`
        );
        const shape = (v) => [
          v.width,
          v.height,
          v.radius,
          v.fill,
          v.stroke,
          v.ink,
          v.disabledOpacity,
          v.dot.width,
          v.dot.x,
        ];
        assert.deepEqual(shape(s), shape(on), `${tag}: mixed mark must reuse checked geometry`);
        assert.deepEqual(s.dot.path, dash.dot.path);
      }
      paths = { checked: polyline(on.dot.path), mixed: polyline(dash.dot.path) };
      assert.equal(paths.checked.stroke, paths.mixed.stroke);
      assert.equal(paths.checked.view, paths.mixed.view);
    } else {
      assert.deepEqual(off.events, [
        on.after ? { checked: true, value: 'probe-value' } : { checked: true },
      ]);
      assert.deepEqual(on.events, on.after ? [] : [{ checked: false }]);
    }
    return {
      shape: {
        caption: on.caption,
        width: on.width,
        height: on.height,
        radius: on.radius,
        diameter: on.dot.width,
        offX: off.dot?.x,
        onX: on.dot.x,
      },
      behavior: {
        paths,
        selectOnly: on.after,
        hideOff: !off.dot,
        disabledOpacity: on.disabledOpacity,
        interaction: [off.interaction, on.interaction],
        offFill: off.fill,
        onFill: on.fill,
        offStroke: off.stroke,
        onStroke: on.stroke,
        ink: on.ink,
      },
    };
  }
  const sm = variant('sm');
  const md = variant('md');
  assert.deepEqual(sm.behavior, md.behavior, `${tag}: size-specific behavior needs a new adapter`);
  return { tag, sm: sm.shape, md: md.shape, ...md.behavior };
}
