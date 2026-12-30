import { createRenderer } from 'vue';
import { REMOTE_UI_LIMITS as limits, isRemoteAsset, validateRemoteCss } from './remote_ui.js';
import {
  copyRemoteData,
  remoteComponentCall,
  remoteComponentEvent,
  remoteComponentProperty,
} from './remote_components.js';
import type {
  RemoteData,
  RemoteEvent,
  RemoteEventType,
  RemoteNode,
  RemoteOperation,
} from './remote_ui.js';

const events = new Set<RemoteEventType>([
  'click',
  'contextmenu',
  'input',
  'change',
  'keydown',
  'focus',
  'blur',
  'submit',
]);
type Listener = (event: unknown) => unknown;
type Binding = { id: number; model: Listener[]; handlers: Listener[] };

function styleText(value: unknown): string {
  if (Array.isArray(value)) return value.map(styleText).filter(Boolean).join(';');
  const entries =
    typeof value === 'string'
      ? value
          .split(';')
          .filter((rule) => rule.includes(':'))
          .map((rule) => [
            rule.slice(0, rule.indexOf(':')).trim(),
            rule.slice(rule.indexOf(':') + 1).trim(),
          ])
      : Object.entries(value ?? {});
  const rules: string[] = [];
  for (const [key, raw] of entries) {
    if (!/^(--)?[a-z][\w-]*$/i.test(key) || (typeof raw !== 'string' && typeof raw !== 'number'))
      continue;
    const name = key.startsWith('--') ? key : key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    if (!raw && raw !== 0) continue;
    if (String(raw).includes(';')) continue;
    const rule = `${name}:${raw}`;
    try {
      validateRemoteCss(rule, true);
    } catch {
      continue;
    }
    rules.push(rule);
  }
  return rules.join(';');
}

export function createWidgetRenderer(
  record: (op: RemoteOperation) => boolean | void,
  fail: (error: unknown) => void,
  tracking: () => boolean
) {
  let nextId = 1;
  let nextBinding = 1;
  const live = new Map<number, Node>();

  class Node {
    readonly id = nextId++;
    parent: Node | null = null;
    children: Node[] = [];
    props: Record<string, RemoteData> = Object.create(null);
    bindings = new Map<RemoteEventType, Binding>();
    constructor(
      readonly tag: string,
      public text?: string
    ) {}

    serialize(): RemoteNode {
      const node: RemoteNode = { id: this.id, tag: this.tag };
      if (this.text !== undefined) node.text = this.text;
      if (Object.keys(this.props).length) node.props = { ...this.props };
      if (this.bindings.size) {
        node.events = {};
        for (const [name, binding] of this.bindings) node.events[name] = binding.id;
      }
      if (this.children.length) node.children = this.children.map((child) => child.serialize());
      return node;
    }

    set(name: string, value: RemoteData) {
      if ((this.props[name] ?? null) === value) return;
      if (value === null) delete this.props[name];
      else this.props[name] = value;
      if (live.has(this.id)) record({ op: 'setProperty', nodeId: this.id, name, value });
    }

    bind(name: RemoteEventType, handlers: Listener[], model = false) {
      const existing = this.bindings.get(name);
      const binding = existing ?? { id: nextBinding++, handlers: [], model: [] };
      if (model) binding.model.push(...handlers);
      else binding.handlers = handlers;
      const enabled = !!(binding.handlers.length || binding.model.length);
      if (enabled) this.bindings.set(name, binding);
      else this.bindings.delete(name);
      if (!!existing !== enabled && live.has(this.id)) {
        record({ op: 'bind', nodeId: this.id, name, bindingId: enabled ? binding.id : null });
      }
    }

    // Native Vue model directives use this small input surface. IME composition stays at the host.
    addEventListener(name: RemoteEventType, listener: Listener) {
      if (events.has(name)) this.bind(name, [listener], true);
    }

    invoke(name: string, args?: RemoteData): boolean {
      if (!live.has(this.id) || !remoteComponentCall(this.tag, name, args)) return false;
      return (
        record({
          op: 'invoke',
          nodeId: this.id,
          name,
          ...(args !== undefined && { args: copyRemoteData(args) }),
        }) === true
      );
    }
    get tagName() {
      return this.tag.toUpperCase();
    }
    get type() {
      return this.props.type;
    }
    get options(): Node[] {
      return this.children.filter((child) => child.tag === 'option');
    }
    get selected() {
      return !!this.props.selected;
    }
    set selected(value: boolean) {
      this.set('selected', value);
    }
    get selectedIndex() {
      return this.options.findIndex((option) => option.selected);
    }
    set selectedIndex(index: number) {
      this.options.forEach((option, i) => {
        option.selected = index === i;
      });
    }
    get _value() {
      return this.props.value ?? (this.tag === 'option' ? this.children[0]?.text : '');
    }
    get value() {
      return String(this._value ?? '');
    }
    set value(value: string | number) {
      this.set('value', value);
    }
    get checked() {
      return !!this.props.checked;
    }
    set checked(value: boolean) {
      this.set('checked', value);
    }
  }

  const root = new Node('div');
  root.set('style', 'display:contents');
  live.set(root.id, root);

  function connect(node: Node, depth: number) {
    if (depth > limits.depth || live.size >= limits.nodes)
      return fail(new Error('Remote widget tree too large'));
    live.set(node.id, node);
    for (const child of node.children) connect(child, depth + 1);
  }

  function disconnect(node: Node) {
    live.delete(node.id);
    for (const child of node.children) disconnect(child);
  }

  function detach(node: Node) {
    if (!node.parent) return;
    const siblings = node.parent.children;
    siblings.splice(siblings.indexOf(node), 1);
    node.parent = null;
  }

  function remove(node: Node) {
    detach(node);
    if (!live.has(node.id)) return;
    disconnect(node);
    record({ op: 'remove', nodeId: node.id });
  }

  function insert(node: Node, parent: Node, anchor?: Node | null) {
    if (node === anchor) return;
    const moving = live.has(node.id);
    if (moving && !live.has(parent.id)) remove(node);
    else detach(node);
    const index = anchor ? parent.children.indexOf(anchor) : parent.children.length;
    parent.children.splice(index, 0, node);
    node.parent = parent;
    if (!live.has(parent.id)) return;
    if (moving) {
      record({ op: 'move', nodeId: node.id, parentId: parent.id, index });
    } else {
      let depth = 1;
      for (let p: Node | null = parent; p; p = p.parent) depth++;
      connect(node, depth);
      if (tracking()) record({ op: 'insert', parentId: parent.id, index, node: node.serialize() });
    }
  }

  function setText(node: Node, value: string) {
    if (node.text === value) return;
    node.text = value;
    if (live.has(node.id)) record({ op: 'setText', nodeId: node.id, value });
  }

  function patchProp(node: Node, key: string, _previous: unknown, value: unknown) {
    if (/^on/i.test(key)) {
      const name = key
        .slice(2)
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .toLowerCase() as RemoteEventType;
      if (events.has(name) || remoteComponentEvent(node.tag, name))
        node.bind(
          name,
          [value].flat().filter((fn): fn is Listener => typeof fn === 'function')
        );
      return;
    }
    if (
      /^(innerHTML|outerHTML|srcdoc|xlink:href|srcset|__proto__|constructor|prototype)$/i.test(key)
    )
      return;
    if (key.toLowerCase() === 'href' && node.tag !== 'gt-link') return;
    if (key === 'style') value = styleText(value) || null;
    if (key === 'progress-rate') key = 'progressRate';
    if (key === 'src' && !isRemoteAsset(value)) value = null;
    const componentProperty = remoteComponentProperty(node.tag, key);
    if (node.tag === 'gt-tooltip' && key === 'anchor' && value instanceof Node) value = value.id;
    if (componentProperty && value !== null && typeof value === 'object') {
      const copy = copyRemoteData(value);
      if (copy === undefined) throw new TypeError(`Invalid data for ${node.tag}.${key}`);
      node.set(key, copy);
      return;
    }
    if (
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    ) {
      node.set(key, value);
    } else node.set(key, null);
  }

  function createElement(tag: string) {
    if (/^(script|style|iframe|object|embed|link|meta|base|foreignObject)$/i.test(tag)) {
      fail(new Error('Unsupported remote element'));
      return new Node('#comment');
    }
    return new Node(tag);
  }

  // Vue hoists runs of static siblings into createStaticVNode. Decode only compiler output,
  // running each attribute through the normal property filter without creating a browser DOM.
  function insertStaticContent(source: string, parent: Node, anchor: Node | null): [Node, Node] {
    const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
    const decode = (text: string) =>
      text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => entities[name]);
    const fragment = new Node('div');
    let current = fragment;
    const tokens =
      /<!--([\s\S]*?)-->|<\/(\w[\w-]*)>|<([\w-]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/gy;
    while (tokens.lastIndex < source.length) {
      const token = tokens.exec(source);
      if (!token) throw new Error('Invalid static widget content');
      const [, comment, end, tag, attrs, selfClosing, text] = token;
      if (end) {
        if (!current.parent || current.tag !== end) throw new Error('Invalid static closing tag');
        current = current.parent;
      } else if (tag) {
        const node = createElement(tag);
        for (const [, key, raw] of attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) {
          patchProp(node, key, null, raw === undefined ? '' : decode(raw));
        }
        insert(node, current);
        if (!selfClosing && !/^(img|input|hr|br)$/.test(tag)) current = node;
      } else {
        insert(
          comment !== undefined ? new Node('#comment', comment) : new Node('#text', decode(text)),
          current
        );
      }
    }
    const children = fragment.children.slice();
    if (current !== fragment || !children.length) throw new Error('Invalid static fragment');
    for (const child of children) insert(child, parent, anchor);
    return [children[0], children[children.length - 1]];
  }

  const { createApp } = createRenderer<Node, Node>({
    createElement,
    insertStaticContent,
    createText: (text) => new Node('#text', text),
    createComment: (text) => new Node('#comment', text),
    setText,
    setElementText(node, text) {
      const [child] = node.children;
      if (node.children.length === 1 && child.tag === '#text' && text) return setText(child, text);
      while (node.children.length) remove(node.children[node.children.length - 1]);
      if (text) insert(new Node('#text', text), node);
    },
    insert,
    remove,
    patchProp,
    parentNode: (node) => node.parent,
    nextSibling(node) {
      const siblings = node.parent?.children;
      return siblings?.[siblings.indexOf(node) + 1] ?? null;
    },
    setScopeId: (node, id) => node.set(id, ''),
  });

  function dispatch(input: RemoteEvent) {
    const node = live.get(input.nodeId);
    const binding = node?.bindings.get(input.name);
    if (!node || !binding || binding.id !== input.bindingId) return false;
    const { value, name, key } = input;
    const toggle = typeof value === 'boolean';
    const target = {
      checked: toggle ? value : node.checked,
      value: toggle || value === undefined ? node.value : String(value),
      get valueAsNumber() {
        return this.value === '' ? NaN : Number(this.value);
      },
      type: node.type,
    };
    const event = {
      type: name,
      key,
      detail: input.detail,
      target,
      currentTarget: target,
      preventDefault() {},
      stopPropagation() {},
    };
    // A range commit can outpace the last coalesced input. Update v-model without replaying @input.
    const finalInput =
      name === 'change' && node.type === 'range' && target.value !== node.value
        ? (node.bindings.get('input')?.model ?? [])
        : [];
    if ((binding.model.length || finalInput.length) && value !== undefined) {
      if (toggle) node.checked = value;
      else if (node.tag === 'select')
        node.selectedIndex = node.options.findIndex((option) => option.value === String(value));
      else node.value = value;
    }
    for (const listener of [...finalInput, ...binding.model, ...binding.handlers]) {
      try {
        Promise.resolve(listener(event)).catch(fail);
      } catch (error) {
        fail(error);
        return false;
      }
    }
    return true;
  }

  return {
    root,
    createApp,
    snapshot: () => root.serialize(),
    dispatch,
    has: (id: number) => live.has(id),
  };
}
