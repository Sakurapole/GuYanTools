import { defineCustomElements } from '/core/loader.js';
import { generatedStories, stories } from './catalog.mjs';
import { bindingsFor, mountSlots } from './composition.mjs';
import { iconElement } from './vectors.mjs';
import { installInteractionProbe } from './interaction-browser.mjs';

defineCustomElements();
const stage = document.querySelector('main');
let current, root, preview, toolbarItems;
let revision = 0;

// Never replace real pointer input with a preview state. A late Stencil render
// from a previous story must not install overrides on the current control.
async function previewInteraction(story, props) {
  const token = ++revision;
  preview?.dispose();
  preview = null;
  if (props.reducedMotion) stage.style.setProperty('--gt-motion-preference', 'reduce');
  else stage.style.removeProperty('--gt-motion-preference');
  if (
    !generatedStories.includes(story.id) ||
    props.disabled ||
    !(props.hovered || props.pressed || props.reducedMotion)
  )
    return;
  const host = story.id === 'setting-row' ? root.querySelector('gt-switch') : root;
  await customElements.whenDefined(host.localName);
  await host.componentOnReady?.();
  await new Promise(requestAnimationFrame);
  if (token !== revision || !host.isConnected) return;
  preview = installInteractionProbe(host, { preservePointer: true });
  preview.set(props);
}
const emit = (name, detail) =>
  parent.postMessage({ type: 'web', name, detail, component: current.id }, location.origin);
function element(tag, text, slot) {
  const child = document.createElement(tag);
  if (text != null) child.textContent = text;
  if (slot) child.slot = slot;
  return child;
}
function configure(story, p) {
  root.toggleAttribute('data-preview-focus', !!p.focused && !p.disabled);
  root.toggleAttribute('data-reduced-motion', !!p.reducedMotion);
  for (const token of ['normal', 'fast', 'press', 'duration']) {
    if (p.reducedMotion) root.style.setProperty('--gt-motion-' + token, '0ms');
    else root.style.removeProperty('--gt-motion-' + token);
  }
  for (const [key, value] of Object.entries(p)) {
    // prefix/suffix are slot content; Element.prefix is a read-only namespace property.
    if (story.id === 'button' && (key === 'prefix' || key === 'suffix')) continue;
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
function appendMenu(menu, items) {
  for (const item of items) {
    if (item.divider) {
      menu.append(element('gt-menu-divider'));
      continue;
    }
    const row = element('gt-menu-item', item.label);
    row.disabled = item.disabled === true;
    row.danger = item.danger === true;
    row.menuItemId = item.id;
    if (item.icon) {
      const icon = element('span', item.icon, 'icon');
      icon.setAttribute('aria-hidden', 'true');
      row.append(icon);
    }
    if (item.children?.length) {
      const submenu = element('gt-menu', null, 'submenu');
      appendMenu(submenu, item.children);
      row.append(submenu);
    }
    menu.append(row);
  }
}
function mount(story, p) {
  current = story;
  toolbarItems = p.items;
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
  const icon = (name, slot) => {
    if (!name) return;
    const node = iconElement(name) ?? element('span', name);
    if (slot) node.setAttribute('slot', slot);
    else node.classList.add('preview-icon');
    root.append(node);
  };
  switch (story.id) {
    case 'text':
      root.textContent = p.value;
      break;
    case 'button':
      icon(p.prefix, 'prefix');
      root.append(p.label);
      icon(p.suffix, 'suffix');
      break;
    case 'link':
    case 'radio':
    case 'menu-item':
      root.textContent = p.label;
      break;
    case 'icon-button':
      icon(p.icon);
      break;
    case 'card':
    case 'toolbar':
    case 'panel-header':
      mountSlots(root, p, bindingsFor(story.tag));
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
      root.setAttribute('aria-label', p.label);
      if (!p.visible) {
        const trigger = element('gt-button', p.label);
        trigger.addEventListener('gt-click', (e) => {
          e.stopPropagation();
          trigger.remove();
          root.visible = true;
          emit('gt-open-change', { open: true, reason: 'button' });
        });
        stage.append(trigger);
      }
      appendMenu(root, p.items);
      break;
    case 'popup-surface':
    case 'disclosure':
    case 'expandable-card':
      root.textContent = p.description;
      break;
    case 'setting-row': {
      // The control part wraps a default slot, not a slot named "control".
      const control = add('gt-switch');
      control.checked = p.checked;
      control.disabled = p.disabled;
      control.setAttribute('aria-label', p.label);
      control.toggleAttribute('data-preview-focus', !!p.focused && !p.disabled);
      break;
    }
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
    if (current.id === 'toolbar' && e.type === 'gt-click' && e.target.dataset.portIndex != null) {
      const index = Number(e.target.dataset.portIndex);
      emit(e.type, { disabled: data.disabled, id: toolbarItems[index]?.id });
      return;
    }
    if (current.id === 'menu' && e.type === 'gt-click' && e.target.localName === 'gt-menu-item') {
      emit(e.type, { ...data, id: e.target.menuItemId });
      return;
    }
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
  await previewInteraction(story, props);
});
parent.postMessage({ type: 'ready' }, location.origin);
