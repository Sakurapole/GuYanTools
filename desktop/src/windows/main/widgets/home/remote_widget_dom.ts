import type { RemoteHostApi, RemoteTree, RemoteNode, RemoteValue } from '@guyantools/plugin-sdk';
import { remoteWidgetAssets } from './remote_widget_assets';
import { remoteWidgetInput } from './remote_widget_input';

// The SDK validates the complete frame before it can reach this renderer. Never
// instantiate a plugin-selected custom element or assign arbitrary DOM properties.
const mapped = new Map(
  Object.entries({
    'gt-button': 'button',
    'gt-icon-button': 'button',
    'gt-input': 'input',
    'gt-slider': 'input',
    'gt-switch': 'input',
    'gt-checkbox': 'input',
    'gt-progress': 'progress',
    'gt-image': 'img',
    'gt-select': 'select',
    'gt-badge': 'span',
    'gt-tag': 'span',
    'gt-card': 'section',
    'gt-icon': 'span',
  })
);
const svg = new Set([
  'svg',
  'path',
  'circle',
  'rect',
  'line',
  'polyline',
  'polygon',
  'g',
  'text',
  'title',
]);
const bool = new Set([
  'disabled',
  'checked',
  'readonly',
  'hidden',
  'required',
  'multiple',
  'selected',
]);
function normalize(node: RemoteNode) {
  const props = node.props;
  if (!props || (!node.tag.startsWith('gt-') && !('progress-rate' in props))) return node;
  const mappedProps = { ...props };
  if (props['progress-rate'] !== undefined) mappedProps.progressRate = props['progress-rate'];
  const model = props.modelValue ?? props['model-value'];
  if (model !== undefined) mappedProps[typeof model === 'boolean' ? 'checked' : 'value'] = model;
  if (props.label !== undefined) mappedProps['aria-label'] ??= props.label;
  if (node.tag.startsWith('gt-')) delete mappedProps.type;
  return { ...node, props: mappedProps };
}

function create(tag: string): Node {
  if (tag === '#text') return document.createTextNode('');
  if (tag === '#comment') return document.createComment('');
  if (svg.has(tag)) return document.createElementNS('http://www.w3.org/2000/svg', tag);
  const el = document.createElement(mapped.get(tag) ?? tag);
  if (el instanceof HTMLButtonElement) el.type = 'button';
  if (el instanceof HTMLImageElement) el.draggable = false;
  if (tag === 'gt-slider') el.setAttribute('type', 'range');
  if (tag === 'gt-checkbox' || tag === 'gt-switch') el.setAttribute('type', 'checkbox');
  if (tag === 'gt-switch') el.setAttribute('role', 'switch');
  return el;
}

function attribute(el: Element, key: string, value?: RemoteValue) {
  if (
    key === 'progressRate' ||
    key === 'src' ||
    (key === 'value' && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement))
  )
    return;
  if (key === 'readOnly') key = 'readonly';
  if (bool.has(key)) {
    const on = value !== undefined && value !== false && value !== 'false';
    el.toggleAttribute(key, on);
    if (key === 'checked' && el instanceof HTMLInputElement) el.checked = on;
  } else if (value === undefined) el.removeAttribute(key);
  else el.setAttribute(key, String(value));
}

export function remoteWidgetDom(
  root: ShadowRoot,
  api: RemoteHostApi,
  session: string,
  dispatch: Parameters<typeof remoteWidgetInput>[2]
) {
  const assets = remoteWidgetAssets(api, session);
  const nodes = new WeakMap<Node, RemoteNode>();
  const input = remoteWidgetInput(root, nodes, dispatch);
  let elements = new Map<number, Node>();
  const style = document.createElement('style');
  const base = document.createElement('style');
  base.textContent = `:focus-visible {outline: 2px solid currentColor !important; outline-offset: -2px !important}
    :host([data-paused]) *, :host([data-paused]) *::before, :host([data-paused]) *::after {animation-play-state:paused!important}`;
  root.append(base, style);

  function render(tree: RemoteTree, rebind = false) {
    // A new context can renumber every node. Keep the same surface root when
    // its tag still matches, without letting a child reuse that element twice.
    const oldRoot = style.nextSibling;
    const retained = new Map<number, Node>();
    if (rebind && oldRoot && nodes.get(oldRoot)?.tag === tree.root.tag) {
      retained.set(tree.root.id, oldRoot);
      const component = tree.root.children?.[0];
      if (
        tree.root.props?.style === 'display:contents' &&
        tree.root.children?.length === 1 &&
        oldRoot.firstChild &&
        nodes.get(oldRoot.firstChild)?.tag === component.tag
      )
        retained.set(component.id, oldRoot.firstChild);
    }
    const reused = new Set(retained.values());
    const next = new Map<number, Node>();
    // Reconcile in preorder so a moved child can be detached from an old
    // ancestor without removing the subtree still needed by a later sibling.
    function place(node: RemoteNode, parent: Node, before: Node | null) {
      node = normalize(node);
      const existing = rebind ? retained.get(node.id) : elements.get(node.id);
      const el = existing && nodes.get(existing)?.tag === node.tag ? existing : create(node.tag);
      const prev = nodes.get(el);
      next.set(node.id, el);
      nodes.set(el, node);
      if (el !== before) {
        if (
          el.isConnected &&
          parent instanceof Element &&
          'moveBefore' in parent &&
          typeof parent.moveBefore === 'function'
        )
          parent.moveBefore(el, before);
        else parent.insertBefore(el, before);
      }
      if (!(el instanceof Element)) {
        if (node.text !== prev?.text) el.nodeValue = node.text ?? '';
        return el;
      }
      for (const key of Object.keys(prev?.props ?? {})) {
        if (node.props?.[key] === undefined) attribute(el, key);
      }
      for (const [key, value] of Object.entries(node.props ?? {})) {
        if (prev?.props?.[key] !== value) attribute(el, key, value);
      }
      if (el instanceof HTMLImageElement) assets.set(el, node.props?.src as string | undefined);
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
        input.update(el, node, prev);
      if (node.children?.length) {
        if (prev?.text !== undefined && !prev.children?.length) el.textContent = '';
        let child = el.firstChild as Node | null;
        for (const item of node.children) child = place(item, el, child).nextSibling;
      } else if (prev?.text !== node.text || prev?.children?.length)
        el.textContent = node.text ?? '';
      if (el instanceof HTMLSelectElement && node.props?.value !== undefined)
        el.value = String(node.props.value);
      return el;
    }
    if (tree.css !== style.textContent) style.textContent = tree.css;
    place(tree.root, root, style.nextSibling);
    for (const [id, el] of elements) {
      if (next.get(id) === el || reused.has(el)) continue;
      if (el instanceof HTMLImageElement) assets.set(el);
      if (el instanceof Element) input.remove(el);
      el.parentNode?.removeChild(el);
      nodes.delete(el);
    }
    elements = next;
  }
  return {
    render,
    clear() {
      for (const el of elements.values()) {
        if (el instanceof Element) input.remove(el);
        nodes.delete(el);
      }
      assets.dispose();
      elements.clear();
      style.textContent = '';
      root.replaceChildren(base, style);
    },
    state(visible: boolean, interactive: boolean) {
      root.host.toggleAttribute('data-paused', !visible);
      input.state(visible, interactive);
    },
    dispose() {
      input.dispose();
      assets.dispose();
      elements.clear();
      root.replaceChildren();
    },
  };
}
