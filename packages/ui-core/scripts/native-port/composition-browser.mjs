import { mountSlots } from './composition.mjs';

export function mountComposition(cell, host, state, profile) {
  cell.style.width = state.available + 'px';
  cell.style.lineHeight = '1.5';
  for (const field of profile.fields) {
    if (Object.hasOwn(state.content, field)) host[field] = state.content[field];
    if (Object.hasOwn(profile.axes, field)) host[field] = state[field];
  }
  mountSlots(host, state.content, profile.bindings);
}

// Link every measured node back to the corresponding source node. Slots are
// expanded from the actual assignments, not guessed from part or tag names.
export function measureComposition(host, state, profile, roles, typography, px) {
  const outer = host.getBoundingClientRect();
  const props = state.content;
  const expect = (ok, why) => {
    if (!ok) throw Error(state.tag + ': ' + why);
  };
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x - outer.x, y: r.y - outer.y, width: r.width, height: r.height };
  };
  const unit = (v) => (v === 'normal' ? 0 : px(v));
  const nodes = [];
  function read(ast, el, path, parentRow = false) {
    expect(
      el && el.localName === ast.tag && (el.getAttribute('part') ?? undefined) === ast.part,
      'TSX/DOM mismatch at ' + path
    );
    const css = getComputedStyle(el);
    const slot = ast.children.find((c) => c.tag === 'slot');
    const binding = slot ? profile.bindings[slot.slot] : ast.kind === 'button' ? ast : null;
    const target = slot && el.querySelector(':scope > slot');
    if (slot)
      expect(ast.children.length === 1 && target?.name === slot.slot, 'unexpected slot at ' + path);
    const assigned = target ? target.assignedElements() : [];
    const visible = css.display !== 'none';
    if (ast.hidden)
      expect(
        ast.hidden.not && slot && visible === Boolean(assigned.length),
        'unsupported hidden state ' + path
      );
    else expect(visible, 'unexpected hidden node ' + path);
    if (!visible) return;
    const row = css.display.includes('flex') && css.flexDirection === 'row';
    expect(
      ['block', 'flex', 'inline-flex'].includes(css.display) &&
        ['row', 'column'].includes(css.flexDirection) &&
        ['nowrap', 'wrap'].includes(css.flexWrap) &&
        css.order === '0' &&
        css.transform === 'none' &&
        css.opacity === '1' &&
        css.backgroundImage === 'none' &&
        ['static', 'relative'].includes(css.position),
      'unsupported layout ' + path
    );
    const hostNode = el.parentNode === host.shadowRoot;
    const skin = hostNode ? getComputedStyle(host) : css;
    const sides = ['Top', 'Right', 'Bottom', 'Left'];
    const [top, right, bottom, left] = sides.map((side) => px(skin['border' + side + 'Width']));
    const border = right;
    expect(
      left === right && (!right || (top === right && bottom === right)),
      'unsupported border ' + path
    );
    for (const side of sides)
      if (px(skin['border' + side + 'Width']))
        expect(
          skin['border' + side + 'Style'] === 'solid' &&
            roles(skin['border' + side + 'Color']).includes('border'),
          'unsupported divider ' + path
        );
    const padding = sides.map((side) => px(css['padding' + side]));
    const autoStart = el.computedStyleMap().get('margin-left').toString() === 'auto';
    expect(
      css.marginRight === '0px' &&
        (autoStart || css.marginLeft === '0px') &&
        css.marginBottom === '0px',
      'unsupported margins ' + path
    );
    padding[0] += px(css.marginTop);
    const fill = roles(skin.backgroundColor).find((role) =>
      ['surface', 'surface-muted', 'transparent'].includes(role)
    );
    expect(fill, 'unrecognized surface ' + path);
    let shadow = 0;
    if (skin.boxShadow !== 'none') {
      const probe = document.createElement('span');
      host.parentNode.append(probe);
      for (const [i, size] of ['sm', 'md'].entries()) {
        probe.style.boxShadow = skin.getPropertyValue('--gt-shadow-' + size);
        if (getComputedStyle(probe).boxShadow === skin.boxShadow) shadow = i + 1;
      }
      probe.remove();
      expect(shadow, 'unsupported shadow ' + path);
    }
    const style = {
      row,
      wrap: css.flexWrap === 'wrap',
      gap: unit(row ? css.columnGap : css.rowGap),
      align: row ? css.alignItems : 'normal',
      justify: row ? css.justifyContent : 'normal',
      grow: parentRow ? Number(css.flexGrow) : 0,
      shrink: parentRow ? Number(css.flexShrink) : 0,
      autoStart,
      padding,
      before: top - border,
      after: bottom - border,
      border,
      radius: px(skin.borderRadius),
      fill,
      shadow,
    };
    const record = { path, style, box: rect(hostNode ? host : el) };
    nodes.push(record);
    if (binding?.kind === 'button') {
      const buttons = slot
        ? assigned.map((child) => (child.matches('gt-button') ? child : child.firstElementChild))
        : [el];
      record.buttons = buttons.map((b) => {
        const control = b?.shadowRoot?.querySelector('button');
        expect(
          control && b.localName === 'gt-button' && b.size === 'sm' && b.variant === 'secondary',
          'expected sm secondary button'
        );
        const events = [];
        const listener = (e) => events.push(e.detail.disabled);
        host.addEventListener('gt-click', listener);
        control.click();
        host.removeEventListener('gt-click', listener);
        expect(
          control.disabled ? events.length === 0 : events.length === 1 && events[0] === false,
          'nested button event'
        );
        return {
          index: Number(b.dataset.portIndex ?? 0),
          label: b.textContent,
          disabled: control.disabled,
          box: rect(b),
        };
      });
    } else if (ast.text || binding?.kind === 'text') {
      const field = ast.text ?? binding.field;
      const text = slot ? assigned[0] : el;
      expect(
        text && text.textContent === props[field] && (!slot || text.dataset.portField === field),
        'text mismatch at ' + path
      );
      const face = getComputedStyle(text);
      const ink = roles(face.color).find((role) => ['text', 'text-muted'].includes(role));
      expect(
        ink && face.whiteSpace === 'normal' && face.textTransform === 'none',
        'unsupported text at ' + path
      );
      // A slotted inline run participates in the parent block's line box.
      record.text = {
        ...typography(text),
        ink,
        line: Math.max(px(face.lineHeight), slot ? px(css.lineHeight) : 0),
      };
    } else {
      let i = 0;
      for (const [index, child] of ast.children.entries()) {
        if (child.when && !props[child.when]) continue;
        read(child, el.children[i++], path + '.' + index, row);
      }
      expect(i === el.children.length, 'unexpected children ' + path);
    }
  }
  read(profile.template, host.shadowRoot.querySelector('[part="base"]'), '0');
  return {
    ...state,
    content: state.content ?? { items: state.items },
    composition: { template: profile.template, bindings: profile.bindings, nodes },
  };
}
