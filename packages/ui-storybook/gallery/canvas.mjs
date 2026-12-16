import { defineCustomElements } from '/core/loader.js';
import { stories } from './catalog.mjs';

defineCustomElements();
const stage = document.querySelector('main');
let current, root;
const emit = (name, detail) =>
  parent.postMessage({ type: 'web', name, detail, component: current.id }, location.origin);
function element(tag, text, slot) {
  const child = document.createElement(tag);
  if (text != null) child.textContent = text;
  if (slot) child.slot = slot;
  return child;
}
function configure(story, p) {
  root.toggleAttribute('data-reduced-motion', !!p.reducedMotion);
  for (const token of ['normal', 'fast', 'press', 'duration']) {
    if (p.reducedMotion) root.style.setProperty('--gt-motion-' + token, '0ms');
    else root.style.removeProperty('--gt-motion-' + token);
  }
  for (const [key, value] of Object.entries(p)) {
    if (key === 'href' && !/^https?:\/\//i.test(value)) continue;
    if (key === 'ariaLabel') {
      root.setAttribute('aria-label', value);
      continue;
    }
    // Only assign documented properties and keep non-component DOM APIs untouched.
    if (key in story.props && key in root && typeof root[key] !== 'function' && key !== 'open')
      root[key] = value;
  }
  if ('open' in p && 'open' in root && typeof root.open !== 'function') root.open = p.open;
}
function mount(story, p) {
  current = story;
  stage.replaceChildren();
  root = element(story.tag);
  configure(story, p);
  const add = (tag, text, slot) => {
    const child = element(tag, text, slot);
    root.append(child);
    return child;
  };
  const button = (label, slot) => {
    const b = add('gt-button', label, slot);
    b.size = 'sm';
    return b;
  };
  switch (story.id) {
    case 'text':
      root.textContent = p.value;
      break;
    case 'button':
    case 'link':
    case 'radio':
    case 'menu-item':
      root.textContent = p.label;
      break;
    case 'icon-button':
      root.textContent = p.icon;
      break;
    case 'card':
      add('strong', p.heading, 'header');
      add('span', p.description);
      add('small', p.footer, 'footer');
      break;
    case 'field':
      add('gt-input').value = p.value;
      break;
    case 'empty-state':
      button(p.actionLabel, 'actions');
      break;
    case 'tooltip':
      button(p.label);
      break;
    case 'file-input': {
      const launch = element('gt-button', p.label);
      launch.disabled = p.disabled;
      launch.addEventListener('gt-click', () => root.open());
      stage.append(launch);
      break;
    }
    case 'drawer':
    case 'dialog':
      add('strong', p.heading, 'header');
      add('p', p.description);
      button(p.actionLabel, 'footer').addEventListener('gt-click', () => {
        root.open = false;
        emit('gt-open-change', { open: false, reason: 'button' });
      });
      break;
    case 'menu':
      p.items.forEach((item, i) => {
        if (i) add('gt-menu-divider');
        add('gt-menu-item', item.label).disabled = item.disabled === true;
      });
      break;
    case 'popup-surface':
    case 'disclosure':
    case 'expandable-card':
      root.textContent = p.description;
      break;
    case 'panel-header':
      button(p.actionLabel, 'actions');
      break;
    case 'toolbar':
      p.items.forEach((item, i) => button(item.label, i ? 'trailing' : 'leading'));
      break;
    case 'setting-row':
      add('gt-switch', null, 'control').checked = p.checked;
      break;
    case 'scrollbar':
      for (let i = 1; i <= 40; i++) add('p', 'Workspace / ' + i);
      break;
    case 'tree-node-item':
      stage.setAttribute('role', 'tree');
      break;
    case 'shared-layout':
      p.items.forEach((label) => {
        add('b', label).dataset.key = label;
      });
      break;
    case 'spotlight':
      add('div', p.label).append(element('gt-button', p.actionLabel));
      break;
    case 'skeleton-morph':
      add('b', p.heading);
      add('p', p.description);
      break;
    case 'compare-slider':
      add('div', null, 'before');
      add('div', null, 'after');
      break;
    case 'completion-burst':
      button(p.label).addEventListener('gt-click', () => root.celebrate());
      break;
  }
  if (story.id !== 'tree-node-item') stage.removeAttribute('role');
  stage.append(root);
}
for (const event of [
  'click',
  'activate',
  'input',
  'change',
  'focus',
  'blur',
  'open-change',
  'after-close',
  'open',
  'close',
  'clear',
  'toggle',
  'remove',
  'confirm',
  'select',
  'enter',
  'scroll',
  'expanded-change',
  'drop',
  'contextmenu',
  'dragstart',
  'dragend',
  'node-drop',
  'reorder',
  'dismiss',
  'mask-click',
  'outside-click',
]) {
  document.addEventListener('gt-' + event, (e) => {
    if (!current) return;
    const data = e.detail;
    if (data instanceof Event) {
      emit(e.type, { scrollTop: data.target?.scrollTop });
      return;
    }
    if (data?.event) {
      const { event: native, ...plain } = data;
      emit(e.type, {
        ...plain,
        files: Array.from(native.target?.files || [], (file) => file.name),
      });
      return;
    }
    emit(e.type, data);
  });
}
window.addEventListener('message', async (e) => {
  if (e.origin !== location.origin || e.source !== parent) return;
  const { component, props, dark, reset } = e.data;
  const story = stories.find((s) => s.id === component);
  if (!story) return;
  document.body.classList.toggle('reduce', !!props.reducedMotion);
  document.documentElement.className = dark ? 'dark' : 'light';
  if (
    reset ||
    current !== story ||
    [
      'text',
      'card',
      'button',
      'icon-button',
      'link',
      'radio',
      'menu-item',
      'field',
      'toolbar',
      'empty-state',
      'tooltip',
      'file-input',
      'drawer',
      'dialog',
      'menu',
      'popup-surface',
      'disclosure',
      'expandable-card',
      'panel-header',
      'setting-row',
      'spotlight',
      'skeleton-morph',
    ].includes(story.id)
  )
    mount(story, props);
  else if (component === 'shared-layout') {
    const view = root;
    await view.capture();
    for (const name of props.items) {
      const node = [...view.children].find((c) => c.dataset.key === name);
      if (node) view.append(node);
    }
    await view.play();
  } else {
    configure(story, props);
    if (component === 'completion-burst' && props.iteration) root.celebrate();
  }
});
parent.postMessage({ type: 'ready' }, location.origin);
