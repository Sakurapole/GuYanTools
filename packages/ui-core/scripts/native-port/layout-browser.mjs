// Capture semantic flex nodes, not a fixed-size snapshot. The child control is
// the same Stencil element as the stand-alone probe, including its real events.
export function mountLayout(cell, host, { available, content, bordered, checked }, profile) {
  cell.style.width = available + 'px';
  cell.style.lineHeight = '1.5';
  Object.assign(host, content, { bordered });
  const control = host.appendChild(document.createElement(profile.control));
  control.checked = checked;
}

export function measureLayout(host, state, profile, roles, typography, px) {
  const root = host.shadowRoot.querySelector('[part="base"]');
  const control = host.firstElementChild;
  const unit = (v) => (v === 'normal' || v === 'auto' ? 0 : px(v));
  function read(el, parent) {
    const css = getComputedStyle(el);
    const part = el.getAttribute('part');
    const r = el.getBoundingClientRect();
    if (
      !part ||
      css.position !== 'static' ||
      css.order !== '0' ||
      css.transform !== 'none' ||
      css.flexBasis !== 'auto' ||
      css.margin !== '0px' ||
      css.alignSelf !== 'auto' ||
      css.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
      css.opacity !== '1' ||
      css.backgroundImage !== 'none' ||
      css.borderTopWidth !== '0px' ||
      css.borderLeftWidth !== '0px' ||
      css.borderRightWidth !== '0px' ||
      (css.borderBottomWidth !== '0px' && (part !== 'base' || css.borderBottomStyle !== 'solid'))
    )
      throw new Error('Unsupported layout style: ' + part);
    const node = {
      part,
      box: { x: r.x - parent.x, y: r.y - parent.y, width: r.width, height: r.height },
      grow: Number(css.flexGrow),
      shrink: Number(css.flexShrink),
      minWidth: css.minWidth,
      minHeight: unit(css.minHeight),
      padding: ['Top', 'Right', 'Bottom', 'Left'].map((side) => px(css['padding' + side])),
    };
    const slot = el.querySelector(':scope > slot');
    if (slot && slot.assignedElements().includes(control)) {
      const button = control.shadowRoot?.querySelector('button')?.getBoundingClientRect();
      if (
        slot.name ||
        control.localName !== profile.control ||
        !button ||
        ['x', 'y', 'width', 'height'].some((k) => button[k] !== r[k])
      )
        throw new Error('Unsupported nested slot');
      return { ...node, kind: 'control', tag: control.localName };
    }
    if (slot) {
      if (
        !profile.fields.includes(slot.name) ||
        slot.name !== part ||
        slot.textContent !== String(state.content[part])
      )
        throw new Error('Unexpected text binding: ' + part);
      return {
        ...node,
        kind: 'text',
        ...typography(el),
        ink: roles(css.color),
        lineHeight: px(css.lineHeight),
        overflow: css.textOverflow,
        whiteSpace: css.whiteSpace,
        clipped: css.overflowX === 'hidden',
        overflowing: el.scrollWidth > el.clientWidth,
      };
    }
    if (css.display !== 'flex' || css.flexWrap !== 'nowrap')
      throw new Error('Expected nowrap flex: ' + part);
    return {
      ...node,
      kind: 'flex',
      direction: css.flexDirection,
      align: css.alignItems === 'normal' ? 'stretch' : css.alignItems,
      justify: css.justifyContent === 'normal' ? 'flex-start' : css.justifyContent,
      gap: unit(css.flexDirection === 'row' ? css.columnGap : css.rowGap),
      border: px(css.borderBottomWidth),
      stroke: px(css.borderBottomWidth) ? roles(css.borderBottomColor) : [],
      children: [...el.children]
        .filter((c) => getComputedStyle(c).display !== 'none')
        .map((c) => read(c, r)),
    };
  }
  const tree = read(root, host.getBoundingClientRect());
  const events = [];
  host.addEventListener('gt-change', (e) => events.push(e.detail));
  control.shadowRoot.querySelector('button').click();
  return { ...state, tree, events };
}
