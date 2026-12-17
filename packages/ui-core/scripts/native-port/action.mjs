import assert from 'node:assert/strict';
import { matrix, profiles, sizes, variants } from './matrix.mjs';
import { typography } from './foundation.mjs';
import { lowerInteraction, validateInteraction } from './interaction.mjs';

const key = (s) => [s.theme, s.size, s.variant, s.active, s.disabled, s.content.name].join('/');
const close = (a, b, reason) => assert.ok(Math.abs(a - b) < 0.05, `${reason}: ${a} vs ${b}`);

// Infer a row, not a screenshot-sized button. Every sampled content case must fit that row.
export function lowerAction(tag, samples) {
  const rows = new Map(samples.map((s) => [key(s), s]));
  const expected = matrix(tag);
  assert.equal(rows.size, samples.length, `${tag}: duplicate samples`);
  assert.equal(rows.size, expected.length, `${tag}: incomplete state matrix`);
  for (const state of expected) {
    const row = rows.get(key(state));
    assert.ok(row && row.tag === tag, `${tag}: missing ${key(state)}`);
    assert.deepEqual(row.content, state.content);
  }
  const get = (
    size,
    name,
    variant = 'primary',
    active = false,
    theme = 'light',
    disabled = false
  ) => rows.get(key({ theme, size, variant, active, disabled, content: { name } }));
  const disabledOpacity = get('md', 'label', 'primary', false, 'light', true).opacity;
  assert.ok(disabledOpacity > 0 && disabledOpacity <= 1);
  const paint = {};
  const interaction = {};
  for (const variant of variants) {
    interaction[variant] = [false, true].map((active) => {
      const [light, dark] = ['light', 'dark'].map((theme) =>
        get('md', 'label', variant, active, theme)
      );
      return lowerInteraction(light, dark, (a, b, where) => {
        const candidates = a.filter((r) => b.includes(r));
        assert.equal(candidates.length, 1, `${where}: ambiguous or missing color role`);
        return candidates[0];
      });
    });
    // Preserve the original rest-only palette in the port report.
    paint[variant] = interaction[variant].map(({ rest: { fill, stroke, ink } }) => ({
      fill,
      stroke,
      ink,
    }));
  }
  const metrics = {};
  for (const size of sizes) {
    const empty = get(size, 'empty');
    const icon = get(size, 'icon');
    const label = get(size, 'label');
    const leading = get(size, 'leading');
    metrics[size] = {
      fixed: icon.width === empty.width ? icon.width : 0,
      icon: icon.parts[0].width,
      height: icon.height,
      labelHeight: label.height,
      pairHeight: leading.height,
      radius: icon.radius,
      gap: label.gap,
      padding: label.padding,
      ...typography(label),
    };
  }
  for (const s of samples) {
    const { content: c, parts } = s;
    const spec = metrics[s.size];
    const where = `${tag}/${key(s)}`;
    assert.deepEqual(s.events, s.disabled ? [] : [{ disabled: false }], `${where}: click`);
    assert.equal(s.opacity, s.disabled ? disabledOpacity : 1, where);
    validateInteraction(s, interaction[s.variant][Number(s.active)], where);
    const icons = Number(!!c.prefix) + Number(!!c.suffix);
    assert.deepEqual(
      parts.map((p) => p.name),
      [c.prefix && 'prefix', c.label && 'label', c.suffix && 'suffix'].filter(Boolean),
      `${where}: slot order`
    );
    assert.equal(
      s.height,
      c.label ? (icons ? spec.pairHeight : spec.labelHeight) : spec.height,
      where
    );
    assert.equal(s.border, 1, `${where}: unsupported border`);
    if (c.circle) assert.ok(s.radius >= s.height / 2, where);
    else assert.equal(s.radius, spec.radius, where);
    assert.equal(s.padding, c.label ? spec.padding : 0, where);
    if (c.label)
      assert.deepEqual(
        [s.gap, s.font, s.weight, s.family],
        [spec.gap, spec.font, spec.weight, spec.family],
        where
      );
    const rowWidth =
      parts.reduce((w, p) => w + p.width, 0) + Math.max(0, parts.length - 1) * spec.gap;
    const intrinsic = !c.label && spec.fixed ? spec.fixed : rowWidth + 2 * (s.padding + s.border);
    close(s.width, c.block ? 600 : intrinsic, `${where}: row width`);
    let x = (s.width - rowWidth) / 2;
    for (const part of parts) {
      if (part.name !== 'label')
        assert.deepEqual([part.width, part.height], [spec.icon, spec.icon], where);
      close(part.x, x, `${where}: horizontal centering`);
      // A browser inline-flex baseline can add leading below the row. Normalize it in native layouts.
      assert.ok(
        Math.abs(part.y + part.height / 2 - s.height / 2) <= 1,
        `${where}: vertical centering`
      );
      x += part.width + spec.gap;
    }
  }
  const profile = profiles[tag];
  return {
    tag,
    metrics,
    paint,
    interaction,
    disabledOpacity,
    defaultVariant: samples[0].defaultVariant,
    block: !!profile.block,
    circle: !!profile.circle,
    suffix: !!profile.named,
  };
}
