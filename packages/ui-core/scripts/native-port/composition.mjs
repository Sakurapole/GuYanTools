// Shared by the generator, the Web probe and the Gallery. Keep this module browser-only.
export function bindingsFor(tag) {
  const items = (position) => ({
    kind: 'button',
    tag: 'gt-button',
    field: 'items',
    repeat: true,
    position,
  });
  switch (tag) {
    case 'gt-card':
      return {
        header: { kind: 'text', tag: 'strong', field: 'heading', optional: true },
        '': { kind: 'text', tag: 'span', field: 'description' },
        footer: { kind: 'text', tag: 'small', field: 'footer', optional: true },
      };
    case 'gt-panel-header':
      return {
        actions: { kind: 'button', tag: 'gt-button', field: 'actionLabel', optional: true },
      };
    case 'gt-toolbar':
      return { leading: items('leading'), '': items('main'), trailing: items('trailing') };
    default:
      return {};
  }
}

const record = (value) =>
  value !== null &&
  typeof value === 'object' &&
  [null, Object.prototype].includes(Object.getPrototypeOf(value));
const field = (name) =>
  typeof name === 'string' &&
  /^[a-zA-Z][a-zA-Z0-9_]*$/.test(name) &&
  name !== 'prototype' &&
  !(name in Object.prototype);
const token = (name) => typeof name === 'string' && name.length > 0 && name.split('-').every(field);
const partName = (name) =>
  typeof name === 'string' && name.trim().length > 0 && name.trim().split(/\s+/).every(token);
const slotName = (name) => name === '' || token(name);
const componentTag = (name) =>
  typeof name === 'string' && /^gt-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name);
const layoutTags = new Set([
  'article',
  'section',
  'main',
  'aside',
  'nav',
  'header',
  'footer',
  'div',
  'span',
  'strong',
  'small',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'slot',
]);
const properties = new Set([
  'variant',
  'size',
  'shape',
  'type',
  'disabled',
  'checked',
  'indeterminate',
  'active',
  'block',
  'value',
  'label',
  'heading',
  'subtitle',
  'title',
  'name',
  'id',
]);
const propertyName = (name) =>
  properties.has(name) || /^(?:aria|data)-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name);
const safeText = (value) => typeof value === 'string' && !/[<>\"\x27\x60\u0000-\u001f]/.test(value);

function checkAttributes(attrs) {
  if (!record(attrs)) throw new Error('Invalid component attributes');
  for (const [key, value] of Object.entries(attrs)) {
    const literal =
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      safeText(value);
    const reference = record(value) && Object.keys(value).length === 1 && field(value.field);
    if (!propertyName(key) || !(literal || reference))
      throw new Error(`Unsafe component attribute: ${key}`);
  }
}

// Check the same serializable tree both immediately after TSX parsing and on input to the linker.
export function inspectTemplate(template) {
  const slots = new Set();
  const tags = new Set();

  function visit(node, root = false) {
    if (!record(node) || !Array.isArray(node.children)) throw new Error('Invalid template node');
    const { tag, part, slot, text, when, hidden, attrs, children } = node;
    const component = componentTag(tag);
    if (component) tags.add(tag);
    else if (!layoutTags.has(tag)) throw new Error(`Unsupported template tag: ${tag}`);

    if (part !== undefined && !partName(part)) throw new Error(`Unsafe part: ${part}`);
    if (tag === 'slot') {
      if (!slotName(slot) || children.length || text !== undefined)
        throw new Error(`Invalid slot: ${slot}`);
      if (slots.has(slot)) throw new Error(`Duplicate slot: ${slot}`);
      slots.add(slot);
    } else if (slot !== undefined) {
      if (root || !slotName(slot)) throw new Error(`Invalid static slot on ${tag}: ${slot}`);
    }

    for (const key of [text, when, node.field]) {
      if (key !== undefined && !field(key)) throw new Error(`Unsafe template field: ${key}`);
    }
    if (node.kind !== undefined || node.field !== undefined) {
      if (
        tag !== 'gt-button' ||
        node.kind !== 'button' ||
        !field(node.field) ||
        children.length ||
        text !== undefined
      )
        throw new Error('Invalid inline button binding');
    }
    if (attrs !== undefined) {
      if (!component) throw new Error(`Unexpected attributes on ${tag}`);
      checkAttributes(attrs);
    }
    children.forEach((child) => visit(child));

    if (hidden !== undefined) {
      const key = hidden?.field;
      const name = typeof key === 'string' && key.startsWith('slots.') ? key.slice(6) : null;
      if (
        !record(hidden) ||
        Object.keys(hidden).some((key) => !['field', 'not'].includes(key)) ||
        (hidden.not !== undefined && hidden.not !== true) ||
        !(name === null ? field(key) : field(name))
      )
        throw new Error('Unsafe hidden condition');
      if (name !== null && !children.some((child) => child.slot === name))
        throw new Error(`Hidden condition references the wrong slot: ${name}`);
    }
  }

  visit(template, true);
  return { slots, tags };
}

function checkedEntries(bindings) {
  if (!record(bindings)) throw new Error('Invalid slot bindings');
  const entries = Object.entries(bindings);
  for (const [name, binding] of entries) {
    if (!slotName(name) || !record(binding)) throw new Error(`Invalid slot binding: ${name}`);
    const { kind, tag, field: key, optional, repeat, position } = binding;
    const keys = ['kind', 'tag', 'field', 'optional', 'repeat', 'position'];
    const text = kind === 'text' && ['strong', 'span', 'small'].includes(tag) && field(key);
    const button = kind === 'button' && tag === 'gt-button';
    const items =
      button &&
      key === 'items' &&
      repeat === true &&
      ['leading', 'main', 'trailing'].includes(position) &&
      name === (position === 'main' ? '' : position);
    const single =
      !Object.hasOwn(binding, 'repeat') &&
      !Object.hasOwn(binding, 'position') &&
      (text || (button && key === 'actionLabel'));
    if (
      (!items && !single) ||
      (optional !== undefined && optional !== true) ||
      Object.keys(binding).some((key) => !keys.includes(key))
    )
      throw new Error(`Unsafe or unsupported slot binding: ${name}`);
  }
  return entries;
}

export function validateBindings(template, bindings, availableTags) {
  const { slots, tags } = inspectTemplate(template);
  for (const [name, binding] of checkedEntries(bindings)) {
    if (!slots.delete(name)) throw new Error(`Unknown slot binding: ${name}`);
    if (binding.kind === 'button') tags.add(binding.tag);
  }
  if (slots.size) throw new Error(`Missing slot binding: ${[...slots].join(', ')}`);
  if (
    !Array.isArray(availableTags) ||
    !availableTags.every(
      (tag) => typeof tag === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(tag)
    )
  )
    throw new Error('Expected a list of safe registered tags');
  for (const tag of tags) {
    if (!availableTags.includes(tag)) throw new Error(`Unregistered child component: ${tag}`);
  }
  return [...tags];
}

// Mounting can also be called without running the compiler, for example by the standalone Gallery.
export function mountSlots(host, props, bindings) {
  if (!host?.ownerDocument || !record(props))
    throw new Error('Expected a DOM host and props object');
  const children = [];
  const positions = new Map();

  function textValue(value) {
    if (value === undefined || value === null) return '';
    if (['string', 'number', 'boolean'].includes(typeof value)) return String(value);
    throw new Error('Slot text must be a primitive value');
  }

  function add(slot, binding, value, index, disabled = false) {
    const { kind, tag, field: key } = binding;
    const element = (name) => {
      const node = host.ownerDocument.createElement(name);
      node.setAttribute('data-port-field', key);
      if (index !== undefined) node.setAttribute('data-port-index', String(index));
      return node;
    };
    let child = element(tag);
    child.textContent = textValue(value);
    if (kind === 'button') {
      child.size = 'sm';
      child.variant = 'secondary';
      child.disabled = disabled;
      // Toolbar and panel header expose named slots as display: contents. Keep the button box in a wrapper.
      if (slot !== '') {
        const wrapper = element('span');
        wrapper.appendChild(child);
        child = wrapper;
      }
    }
    if (slot !== '') child.setAttribute('slot', slot);
    children.push(child);
  }

  for (const [slot, binding] of checkedEntries(bindings)) {
    if (binding.repeat) {
      positions.set(binding.position, [slot, binding]);
      continue;
    }
    const value = props[binding.field];
    if (binding.optional && (value === undefined || value === null || value === '')) continue;
    add(slot, binding, value);
  }

  if (positions.size) {
    const items = props.items ?? [];
    if (!Array.isArray(items)) throw new Error('Expected an items array');
    items.forEach((item, index) => {
      if (!record(item)) throw new Error(`Invalid item at index ${index}`);
      const position = item.slot === undefined ? (index === 0 ? 'leading' : 'trailing') : item.slot;
      if (!['leading', 'main', 'trailing'].includes(position))
        throw new Error(`Unknown item slot at index ${index}`);
      const target = positions.get(position);
      if (!target) throw new Error(`Missing binding for item slot: ${position}`);
      add(...target, item.label, index, item.disabled);
    });
  }

  for (const child of Array.from(host.children)) {
    if (child.hasAttribute('data-port-field')) child.remove();
  }
  host.append(...children);
}
