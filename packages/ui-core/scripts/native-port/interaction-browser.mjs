// No build-time dependencies: the Gallery can use the same pseudo-state probe.
export const pointerStates = {
  rest: {},
  hovered: { hovered: true },
  pressed: { pressed: true },
  hoveredPressed: { hovered: true, pressed: true },
};

const attributes = { hover: 'data-gt-probe-hovered', active: 'data-gt-probe-pressed' };

export function installInteractionProbe(host, { preservePointer = false } = {}) {
  const root = host.shadowRoot;
  const base = root?.querySelector('[part~=base]');
  if (!base) throw new Error(`${host.localName}: install the interaction probe after render`);
  const restore = [];
  const motionRules = [];
  function rewrite(rules) {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        // CSSOM serializes attribute strings with double quotes. Leave those, escapes and
        // the persistent [active] selector intact. An attribute has pseudo-class specificity.
        const original = rule.selectorText;
        const next = original.replace(
          /"(?:\\.|[^"\\])*"|\\.|:(hover|active)(?![\w-])/g,
          (token, name) => {
            if (!name) return token;
            const flag = `[${attributes[name]}]`;
            return preservePointer ? `:is(${token}, ${flag})` : flag;
          }
        );
        if (next !== original) {
          rule.selectorText = next;
          if (rule.selectorText === original) throw new Error(`Cannot simulate ${original}`);
          restore.push(() => {
            rule.selectorText = original;
          });
        }
      } else if (rule instanceof CSSMediaRule) {
        const original = rule.media.mediaText;
        const motion = /^\(prefers-reduced-motion: (no-preference|reduce)\)$/.exec(original);
        if (motion) {
          motionRules.push({ media: rule.media, original, reduce: motion[1] === 'reduce' });
          restore.push(() => {
            rule.media.mediaText = original;
          });
        }
      }
      if (rule.cssRules) rewrite(rule.cssRules);
    }
  }
  // Stencil can share a constructed sheet across many shadow roots. Never patch that
  // sheet in place: a Gallery preview must not change any neighbouring control.
  const originals = new Map();
  const adopted = root.adoptedStyleSheets.map((sheet) => {
    const css = Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n');
    if (!/:(hover|active)\b/.test(css)) return sheet;
    const copy = new CSSStyleSheet();
    copy.replaceSync(css);
    rewrite(copy.cssRules);
    originals.set(copy, sheet);
    return copy;
  });
  if (originals.size) root.adoptedStyleSheets = adopted;
  for (const sheet of root.styleSheets) rewrite(sheet.cssRules);

  // Mark the host and its hit path, including the label around a radio or checkbox.
  const path = [host, base, root.querySelector('[part~=control]')].filter(Boolean);
  function set({ hovered = false, pressed = false, reducedMotion = false } = {}) {
    // Compile normal motion independently of the build machine. Gallery follows the
    // OS unless the preview explicitly requests reduced motion.
    for (const { media, original, reduce } of motionRules) {
      const next =
        preservePointer && !reducedMotion ? original : reducedMotion === reduce ? 'all' : 'not all';
      if (media.mediaText !== next) media.mediaText = next;
    }
    for (const el of path) {
      el.toggleAttribute(attributes.hover, hovered);
      el.toggleAttribute(attributes.active, pressed);
    }
  }
  return {
    set,
    dispose() {
      set();
      for (const undo of restore) undo();
      if (originals.size)
        root.adoptedStyleSheets = root.adoptedStyleSheets.map((s) => originals.get(s) ?? s);
    },
  };
}

// transform and the independent scale longhand can both be present (switch thumb).
function transform(css) {
  const m =
    css.transform === 'none' ? new DOMMatrixReadOnly() : new DOMMatrixReadOnly(css.transform);
  const [sx, sy = sx, sz = 1] = css.scale === 'none' ? [1] : css.scale.split(' ').map(Number);
  if (!m.is2D || m.b || m.c || sz !== 1 || css.rotate !== 'none' || css.translate !== 'none')
    throw new Error(`Unsupported interaction transform: ${css.transform}`);
  return { x: m.e, y: m.f, sx: sx * m.a, sy: sy * m.d };
}

function visualReader({ host, target, sample }, roles, action) {
  const root = host.shadowRoot;
  const base = root.querySelector('[part~=base]');
  const track = target === base ? base : root.querySelector('[part~=control]');
  const box = getComputedStyle(action ? host : track);
  const inner = getComputedStyle(base);
  const hostStyle = getComputedStyle(host);
  const caption = root.querySelector('[part~=label]');
  const label = caption && getComputedStyle(caption);
  const icons = action
    ? Array.from(root.querySelectorAll('[part~=icon]'), (el) => getComputedStyle(el))
    : [];
  const mark = !action && track.firstElementChild && getComputedStyle(track.firstElementChild);
  const path = !action && track.querySelector('path');
  const line = path && getComputedStyle(path);
  let invariant;
  return () => {
    const visual = {
      fill: roles(box.backgroundColor),
      stroke: sample.border ? roles(box.borderColor) : null,
    };
    const fixed = [
      hostStyle.opacity,
      box.opacity,
      inner.opacity,
      box.width,
      box.height,
      box.borderWidth,
      box.borderRadius,
      box.boxShadow,
      box.backgroundImage,
      box.padding,
      inner.gap,
      inner.font,
    ];
    if (label)
      fixed.push(
        label.opacity,
        label.font,
        action ? label.color === inner.color : label.color,
        label.transform,
        label.scale
      );
    const outer = transform(box);
    if (action) {
      const content = transform(inner);
      const scale = icons.map(transform);
      if (
        outer.x ||
        outer.sx !== 1 ||
        outer.sy !== 1 ||
        content.x ||
        content.y ||
        content.sx !== content.sy ||
        scale.some((m) => m.x || m.y || m.sx !== m.sy || m.sx !== scale[0].sx)
      )
        throw new Error(`${sample.tag}: unsupported action transform`);
      fixed.push(inner.backgroundColor, inner.boxShadow);
      for (const icon of icons) fixed.push(icon.opacity, icon.color === inner.color);
      visual.ink = roles(inner.color);
      visual.offsetY = outer.y;
      visual.contentScale = content.sx;
      visual.iconScale = scale[0]?.sx ?? 1;
    } else {
      fixed.push(hostStyle.transform, hostStyle.scale);
      if (line) fixed.push(line.stroke, line.strokeWidth, line.opacity, line.transform);
      if (outer.x || outer.y || outer.sx !== outer.sy)
        throw new Error(`${sample.tag}: unsupported track transform`);
      visual.trackScale = outer.sx;
      visual.thumbScaleY = 1;
      if (mark) {
        fixed.push(
          mark.opacity,
          mark.backgroundColor,
          mark.color,
          mark.boxShadow,
          mark.width,
          mark.height
        );
        if (track === base) {
          const thumb = transform(mark);
          fixed.push(thumb.x, thumb.y, thumb.sx);
          visual.thumbScaleY = thumb.sy;
        } else fixed.push(mark.transform, mark.scale);
      }
    }
    invariant ??= fixed;
    if (fixed.some((value, i) => value !== invariant[i]))
      throw new Error(`${sample.tag}: unsupported interaction-dependent layout or effect`);
    return visual;
  };
}

export function measureInteractions(batch, palettes, isAction) {
  const probes = batch.map((item) => {
    const probe = installInteractionProbe(item.host);
    const read = visualReader(item, palettes[item.state.theme], isAction);
    item.sample.interaction = {};
    return { ...probe, read, sample: item.sample };
  });
  const documentStyle = document.documentElement.style;
  const motionPreference = documentStyle.getPropertyValue('--gt-motion-preference');
  documentStyle.setProperty('--gt-motion-preference', 'no-preference');
  try {
    // Write the entire batch before reading computed style. No pointer events or synthetic clicks.
    for (const [key, state] of Object.entries(pointerStates)) {
      for (const probe of probes) probe.set(state);
      for (const probe of probes) probe.sample.interaction[key] = probe.read();
    }
  } finally {
    for (const probe of probes) probe.dispose();
    if (motionPreference) documentStyle.setProperty('--gt-motion-preference', motionPreference);
    else documentStyle.removeProperty('--gt-motion-preference');
  }
}
