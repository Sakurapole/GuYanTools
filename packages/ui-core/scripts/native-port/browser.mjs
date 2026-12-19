import { measureInteractions } from './interaction-browser.mjs';
import { mountLayout, measureLayout } from './layout-browser.mjs';
import { iconElement } from './vectors.mjs';
import { mountComposition, measureComposition } from './composition-browser.mjs';

// Loaded by the isolated browser, not Node. Only compare colors after Chromium normalizes them.
function palette(colors) {
  const values = { white: '#fff', transparent: 'transparent' };
  for (const role of [
    'surface',
    'border',
    'primary',
    'primary-action',
    'primary-action-hover',
    'surface-muted',
    'text',
    'text-muted',
    'primary-action-text',
    'danger',
    'danger-soft',
    'overlay',
  ]) {
    values[role] = colors[`color-${role}`];
  }
  const swatch = document.body.appendChild(document.createElement('span'));
  for (const [role, color] of Object.entries(values)) {
    if (!color || !CSS.supports('color', color))
      throw new Error(`Missing or unsupported color: ${role}`);
    swatch.style.color = color;
    values[role] = getComputedStyle(swatch).color;
  }
  swatch.remove();
  return (color) => Object.keys(values).filter((key) => values[key] === color);
}

function mount(state, profile, tokens) {
  const { tag, size, theme, disabled, checked, indeterminate, content, active, variant } = state;
  const cell = document.createElement('div');
  cell.style.width = '600px';
  const host = cell.appendChild(document.createElement(tag));
  host.dataset.theme = theme;
  for (const [name, value] of Object.entries({ ...tokens.base, ...tokens.themes[theme] })) {
    host.style.setProperty(`--gt-${name}`, value);
  }
  if (profile.family === 'composition') {
    mountComposition(cell, host, state, profile);
    return { state, host, cell };
  }
  if (profile.family === 'layout') {
    mountLayout(cell, host, state, profile);
    return { state, host, cell };
  }
  Object.assign(host, { size, disabled });
  if (profile.family === 'selection') {
    host.checked = checked;
    if ('label' in host) host.label = 'Workspace 工作区';
    if (profile.mixed) host.indeterminate = indeterminate;
    if ('value' in host) host.value = 'probe-value';
  } else {
    Object.assign(host, { active, variant });
    if (profile.block) host.block = !!content.block;
    if (profile.circle) host.shape = content.circle ? 'circle' : 'square';
    const icon = (slot) => {
      const svg = iconElement(slot === 'prefix' ? '+' : '-');
      if (profile.named) svg.setAttribute('slot', slot);
      host.append(svg);
    };
    if (content.prefix) icon('prefix');
    if (profile.named) host.append(content.label ?? '');
    else host.label = content.label ?? '';
    if (content.suffix) icon('suffix');
  }
  return { state, host, cell };
}

function px(value) {
  if (!/^\d+(\.\d+)?px$/.test(value)) throw new Error(`Expected one pixel length, got ${value}`);
  return parseFloat(value);
}

// Resolve the first available family, not the literal CSS fallback list as one font name.
const faces = new Map();
function typography(el) {
  const css = getComputedStyle(el);
  const stack = css.fontFamily;
  if (!faces.has(stack)) {
    const ctx = document.createElement('canvas').getContext('2d');
    const width = (family, fallback) => {
      ctx.font = `32px "${family}", ${fallback}`;
      return ctx.measureText('GuYanTools WiMi 01234').width;
    };
    const families = stack.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
    const family = families.find((name) => width(name, 'serif') === width(name, 'monospace'));
    if (!family) throw new Error(`No installed UI font in ${stack}`);
    faces.set(stack, family);
  }
  return { family: faces.get(stack), font: px(css.fontSize), weight: Number(css.fontWeight) };
}

function selection(host, target, roles, profile) {
  const base = host.shadowRoot.querySelector('[part="base"]');
  const track = target === base ? base : host.shadowRoot.querySelector('[part="control"]');
  const layer = track?.firstElementChild;
  if (
    !base ||
    !track ||
    track.childElementCount > 1 ||
    (!profile.mixed && (!layer || layer.childElementCount))
  ) {
    throw new Error(`${host.localName}: expected a single indicator`);
  }
  const box = track.getBoundingClientRect();
  const outer = getComputedStyle(track);
  const label = host.shadowRoot.querySelector('[part="label"]');
  const round = (style, rect) =>
    style.borderRadius === '50%' || px(style.borderRadius) >= rect.height / 2;
  if (outer.backgroundImage !== 'none' || (!profile.mixed && !round(outer, box)))
    throw new Error('Unsupported selection track');
  const result = {
    caption: label ? { ...typography(label), gap: px(getComputedStyle(base).columnGap) } : null,
    width: box.width,
    height: box.height,
    opacity: Number(getComputedStyle(base).opacity),
    fill: roles(outer.backgroundColor),
    border: px(outer.borderWidth),
    stroke: px(outer.borderWidth) ? roles(outer.borderColor) : null,
    radius: profile.mixed ? px(outer.borderRadius) : box.height / 2,
    dot: null,
  };
  if (!layer) return result;
  const mark = layer.getBoundingClientRect();
  const inner = getComputedStyle(layer);
  if (inner.opacity === '0') return result;
  if (inner.opacity !== '1' || inner.backgroundImage !== 'none')
    throw new Error('Unsupported indicator paint');
  const dot = {
    x: mark.left - box.left,
    y: mark.top - box.top,
    width: mark.width,
    height: mark.height,
  };
  if (profile.mixed) {
    const path = layer.querySelector('path');
    if (!path || layer.childElementCount !== 1 || !layer.viewBox)
      throw new Error('Expected one SVG path');
    const { x, y, width, height } = layer.viewBox.baseVal;
    const style = getComputedStyle(path);
    if (x || y || width !== height || !width || style.fill !== 'none' || style.transform !== 'none')
      throw new Error('Unsupported SVG viewBox or paint');
    dot.fill = roles(style.stroke);
    dot.path = { d: path.getAttribute('d'), view: width, stroke: px(style.strokeWidth) };
  } else {
    if (!round(inner, mark)) throw new Error('Unsupported indicator radius');
    dot.fill = roles(inner.backgroundColor);
  }
  result.dot = dot;
  return result;
}

function action(host, target, roles) {
  const outer = getComputedStyle(host);
  const inner = getComputedStyle(target);
  const box = host.getBoundingClientRect();
  if (
    outer.backgroundImage !== 'none' ||
    !inner.display.includes('flex') ||
    inner.flexDirection !== 'row' ||
    outer.paddingLeft !== outer.paddingRight ||
    inner.justifyContent !== 'center' ||
    inner.alignItems !== 'center'
  )
    throw new Error(`${host.localName}: expected a centered flex row`);
  const parts = [];
  for (const el of target.children) {
    const rect = el.getBoundingClientRect();
    if (!rect.width || el.hidden) continue;
    const slot = el.matches('slot') ? el : el.querySelector('slot');
    const name = el.part.contains('label') ? 'label' : slot?.name || 'prefix';
    parts.push({
      name,
      x: rect.left - box.left,
      y: rect.top - box.top,
      width: rect.width,
      height: rect.height,
    });
  }
  return {
    width: box.width,
    height: box.height,
    radius: px(outer.borderRadius),
    border: px(outer.borderWidth),
    padding: px(outer.paddingLeft),
    gap: px(inner.columnGap),
    ...typography(host.shadowRoot.querySelector('[part="label"]') ?? target),
    fill: roles(outer.backgroundColor),
    stroke: roles(outer.borderColor),
    ink: roles(inner.color),
    opacity: Number(outer.opacity),
    parts,
  };
}

export async function measure(groups, tokens) {
  const samples = [];
  const frame = () => new Promise(requestAnimationFrame);
  document.body.style.cssText = 'pointer-events:none; margin:0; font:14px "Segoe UI",sans-serif';
  const palettes = Object.fromEntries(
    Object.entries(tokens.themes).map(([theme, colors]) => [theme, palette(colors)])
  );
  const reset = new CSSStyleSheet();
  reset.replaceSync(
    ':host, *, *::before, *::after {transition:none !important; animation:none !important;}'
  );
  for (const { tag, profile, cases } of groups) {
    await import(`./${tag}.mjs`);
    if (profile.control) await import(`./${profile.control}.mjs`);
    for (const dependency of profile.dependencies ?? []) await import(`./${dependency}.mjs`);
    const isAction = profile.family === 'action';
    // A whole batch shares frames. Wait for Stencil's initial render and slotchange before reading geometry.
    for (let start = 0; start < cases.length; start += 96) {
      const batch = cases.slice(start, start + 96).map((state) => mount(state, profile, tokens));
      document.body.replaceChildren(...batch.map((b) => b.cell));
      for (const { host } of batch) host.shadowRoot.adoptedStyleSheets.push(reset);
      await frame();
      await frame();
      if (profile.family === 'composition') {
        for (const { state, host } of batch)
          samples.push(
            measureComposition(host, state, profile, palettes[state.theme], typography, px)
          );
        continue;
      }
      if (profile.family === 'layout') {
        for (const { state, host } of batch) {
          samples.push(measureLayout(host, state, profile, palettes[state.theme], typography, px));
        }
        continue;
      }
      for (const item of batch) {
        const { host, state } = item;
        const target = host.shadowRoot.querySelector('button, input');
        if (!target || target.disabled !== state.disabled)
          throw new Error(`${tag}: missing or disabled target mismatch`);
        const read = isAction ? action : selection;
        const events = [];
        item.target = target;
        item.sample = { ...state, ...read(host, target, palettes[state.theme], profile), events };
        host.addEventListener(isAction ? 'gt-click' : 'gt-change', ({ detail }) =>
          events.push(detail)
        );
      }
      measureInteractions(batch, palettes, isAction);
      for (const { target } of batch) target.click();
      await frame();
      for (const { sample, host } of batch) {
        if (!isAction) sample.after = host.checked;
        if (profile.mixed) sample.afterMixed = host.indeterminate;
        samples.push(sample);
      }
    }
  }
  return samples;
}
