// Read the actual Web Components DOM and Shadow DOM boundaries for one scene.
// Coordinates are logical pixels relative to the Web viewport center.
function readVisualScene(rect, id, props) {
  const panes = Array.from(document.querySelectorAll('#panes figure'), (figure) => {
    const frame = figure.querySelector('div').getBoundingClientRect();
    const content = figure.querySelector('iframe,img');
    const r = content.getBoundingClientRect();
    const name = figure.querySelector('figcaption').textContent.split(' · ')[0];
    if (Math.abs(r.height - 224) > 1)
      throw Error(name + ': comparison crop must be 224 logical pixels high');
    if (
      content.naturalHeight &&
      Math.abs((content.naturalHeight * r.width) / content.naturalWidth - r.height) > 1
    )
      throw Error(name + ': native crop is not ' + r.height + ' logical pixels high');
    return {
      name,
      x: Math.round(r.x + r.width / 2 - rect.x),
      y: Math.round(r.y + r.height / 2 - rect.y),
      w: Math.floor(Math.min(r.width, frame.width)),
      h: Math.floor(Math.min(r.height, frame.height)),
    };
  });
  if (
    panes.length !== 4 ||
    !['Web Components', 'Slint', 'GPUI', 'wgpu'].every((name) =>
      panes.some((pane) => pane.name === name)
    )
  )
    throw Error('Visual scene must contain Web Components, Slint, GPUI and wgpu panes');
  const doc = document.querySelector('#panes iframe').contentDocument;
  const root = doc.querySelector('main > gt-' + id);
  if (!root || !root.shadowRoot) throw Error('Missing Web Shadow DOM root for ' + id);
  const clientWidth = doc.documentElement.clientWidth;
  const clientHeight = doc.documentElement.clientHeight;
  const regions = [];
  const issues = [];
  const check = (ok, name, message) => {
    if (!ok) issues.push({ name, message });
  };
  const part = (host, name) => host && host.shadowRoot.querySelector('[part="' + name + '"]');
  const box = (node) => {
    if (!node || typeof node.getBoundingClientRect !== 'function') return null;
    const r = node.getBoundingClientRect();
    return { x: r.x - clientWidth / 2, y: r.y - clientHeight / 2, w: r.width, h: r.height };
  };
  const host = box(root);
  check(
    host && Math.abs(host.x + host.w / 2) <= 1 && Math.abs(host.y + host.h / 2) <= 2,
    'host',
    'Web host is not centered or is clipped'
  );
  if (['card', 'toolbar', 'panel-header', 'setting-row'].includes(id))
    check(
      host && Math.abs(host.w - Math.min(clientWidth - 48, 440)) <= 1,
      'host',
      'Expected width min(100%, 440px)'
    );
  if (id === 'card' && props.heading && props.description && props.footer)
    check(
      host && Math.abs(host.h - 162) <= 18,
      'card.height',
      'Expected the catalog three-layer Card to be about 162 logical pixels high'
    );

  function add(name, kind, bounds, options) {
    check(bounds && bounds.w > 0 && bounds.h > 0, name, 'Empty Web bounds');
    if (bounds && bounds.w > 0 && bounds.h > 0)
      regions.push(Object.assign({ name, kind, box: bounds }, options || {}));
  }
  function text(name, element, expected) {
    if (!expected) {
      check(!element || !element.getClientRects().length, name, 'Unexpected visible Web text');
      return;
    }
    check(Boolean(element), name, 'Missing Web text boundary');
    if (!element) return;
    const slot = element.querySelector('slot');
    const content = (slot && slot.assignedNodes({ flatten: true })[0]) || element;
    check(content.textContent === expected, name, 'Expected text: ' + expected);
    const range = doc.createRange();
    range.selectNodeContents(content);
    const run = box(range);
    const clip = box(element);
    if (!run || !clip) return;
    run.w = Math.min(run.w, clip.x + clip.w - run.x);
    add(name, 'text', run, { text: expected });
  }
  function rule(name, node, side) {
    const r = box(node);
    const style = node && doc.defaultView.getComputedStyle(node);
    const h = parseFloat(style && style['border' + side + 'Width']) || 0;
    if (r && h > 0)
      add(name, 'rule', Object.assign({}, r, { y: side === 'Top' ? r.y : r.y + r.h - h, h }));
    else check(false, name, 'Missing visible divider');
  }
  function button(name, node, item, nested) {
    const base = part(node, 'base');
    check(Boolean(base), name, 'Missing button Shadow DOM base');
    if (!base) return;
    if (nested)
      check(
        node.size === 'sm' && node.variant === 'secondary',
        name,
        'Expected sm secondary button'
      );
    check(base.disabled === !!item.disabled, name, 'Wrong disabled state');
    add(name, 'surface', box(node), { outline: node.variant === 'secondary' });
    if (item.label) text(name + '.label', part(node, 'label'), item.label);
    ['prefix', 'suffix', 'icon'].forEach((key) => {
      if (!item[key]) return;
      const selector = key === 'icon' ? 'slot:not([name])' : 'slot[name="' + key + '"]';
      const slot = base.querySelector(selector);
      const svg = slot && slot.assignedElements()[0];
      if (!svg || !svg.querySelector('path') || !svg.querySelector('path').getAttribute('d')) {
        check(false, name + '.' + key, 'Missing assigned SVG: ' + item[key]);
        return;
      }
      add(name + '.' + key, 'icon', box(svg), { on: name, icon: item[key] });
    });
  }
  function buttons(group, items) {
    const container = part(root, group);
    const slot = container && container.querySelector('slot');
    check(Boolean(slot), group, 'Missing ' + group + ' slot boundary');
    if (!slot) return;
    const nodes = slot
      .assignedElements()
      .flatMap((el) =>
        el.matches('gt-button') ? [el] : Array.from(el.querySelectorAll('gt-button'))
      );
    check(
      nodes.length === items.length,
      group,
      'Expected ' + items.length + ' buttons, saw ' + nodes.length
    );
    items.forEach((item, i) => {
      if (nodes[i]) button(group + '.' + (item.id || i), nodes[i], item, true);
    });
  }
  function toggle(node) {
    check(Boolean(node), 'track', 'Missing switch boundary');
    if (!node) return;
    const base = part(node, 'base');
    const control = part(node, 'control');
    check(Boolean(base && control), 'track', 'Missing switch Shadow DOM parts');
    if (!base || !control) return;
    check(
      base.getAttribute('aria-checked') === String(props.checked),
      'track',
      'Wrong checked state'
    );
    const track = box(base);
    const thumb = box(control);
    add('track', 'surface', track, {
      sample: {
        x: track.x + (props.checked ? 0.25 : 0.75) * track.w - 3,
        y: track.y + track.h / 2 - 3,
        w: 6,
        h: 6,
      },
    });
    add('thumb', 'surface', thumb, { on: 'track' });
  }

  switch (id) {
    case 'card': {
      add('card', 'surface', host, { outline: props.bordered });
      [
        ['header', props.heading],
        ['body', props.description],
        ['footer', props.footer],
      ].forEach(([name, value]) => {
        const section = part(root, name);
        check(Boolean(section), name, 'Missing Card Shadow DOM section');
        if (!section) return;
        const slot = section.querySelector('slot');
        const nodes = slot ? slot.assignedNodes({ flatten: true }) : [];
        const present = name === 'body' || !!value;
        check(
          nodes.length === Number(present) && section.hidden === !present,
          name,
          'Wrong Card section visibility or slot'
        );
        if (!present || !nodes.length) return;
        if (name !== 'body') rule(name + '.divider', section, name === 'header' ? 'Bottom' : 'Top');
        text(name + '.text', section, value);
      });
      break;
    }
    case 'toolbar':
      props.items.forEach((item, i) =>
        check(
          !item.slot || ['leading', 'main', 'trailing'].includes(item.slot),
          'toolbar.' + (item.id || i),
          'Unsupported toolbar slot: ' + item.slot
        )
      );
      ['leading', 'main', 'trailing'].forEach((group) => {
        const items = props.items.filter(
          (item, i) => (item.slot || (i ? 'trailing' : 'leading')) === group
        );
        buttons(group, items);
        if (group === 'main' && !items.length) {
          const unused = box(part(root, group));
          if (unused && unused.w > 8)
            add('main.empty', 'empty', Object.assign({}, host, { x: unused.x, w: unused.w }));
        }
      });
      break;
    case 'panel-header':
      text('title', part(root, 'title'), props.heading);
      text('subtitle', part(root, 'subtitle'), props.subtitle);
      buttons('actions', props.actionLabel ? [{ id: 'action', label: props.actionLabel }] : []);
      if (!props.actionLabel) {
        check(
          !root.querySelector('gt-button'),
          'actions',
          'Empty actionLabel should not create a button'
        );
        const textBox = box(part(root, 'text'));
        const start = textBox ? textBox.x + textBox.w + 6 : host.x + host.w;
        add(
          'actions.empty',
          'empty',
          Object.assign({}, host, { x: start, w: host.x + host.w - start })
        );
      }
      break;
    case 'button':
    case 'icon-button':
      button(id, root, props, false);
      break;
    case 'switch':
      toggle(root);
      break;
    case 'setting-row': {
      ['label', 'hint', 'value'].forEach((key) => text(key, part(root, key), props[key]));
      if (props.bordered) rule('divider', part(root, 'base'), 'Bottom');
      const controlSlot = part(root, 'control') && part(root, 'control').querySelector('slot');
      toggle(controlSlot && controlSlot.assignedElements()[0]);
      break;
    }
    case 'checkbox':
    case 'radio': {
      const mark = part(root, 'control');
      add('control', 'surface', box(mark));
      const markInk = mark && mark.querySelector('svg,.dot');
      check(Boolean(markInk), props.indeterminate ? 'dash' : 'dot', 'Missing selection mark');
      if (markInk)
        add(props.indeterminate ? 'dash' : 'dot', 'icon', box(markInk), { on: 'control' });
      text('label', part(root, 'label'), props.label);
      break;
    }
    default:
      throw Error('No visual regions for ' + id);
  }
  return { panes, host, regions, issues };
}
module.exports = { readVisualScene };
