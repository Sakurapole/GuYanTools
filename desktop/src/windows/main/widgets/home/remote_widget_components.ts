import {
  remoteComponentProperty,
  remoteComponentTag,
  remotePropValue,
  type RemoteNode,
} from '@guyantools/plugin-sdk';
import { ensureGuYanElements } from '@guyantools/ui-vue';

const selectionControls = new Set(['gt-select', 'gt-tabs']);
const textControls = new Set(['gt-input', 'gt-textarea']);
const inputTypes = new Set(['text', 'search', 'number', 'email', 'password']);
const defaults = new WeakMap<HTMLElement, Map<string, unknown>>();
let selectId = 0;

export function getRemoteComponentTag(tag: string) {
  return remoteComponentTag(tag);
}

export function createRemoteComponent(tag: string): HTMLElement {
  ensureGuYanElements();
  const element = document.createElement(tag);
  if (tag === 'gt-select') element.id = `gt-remote-select-${++selectId}`;
  return element;
}

function nodeText(node: RemoteNode): string {
  if (node.tag === '#comment') return '';
  return node.text ?? node.children?.map(nodeText).join('') ?? '';
}

function options(node?: RemoteNode) {
  return (
    node?.children
      ?.filter((child) => child.tag === 'option')
      .map((child) => {
        const label = nodeText(child).trim();
        return {
          value: String(child.props?.value ?? label),
          label,
          disabled: child.props?.disabled === true || child.props?.disabled === 'true',
        };
      }) ?? []
  );
}

export function remoteComponentChildren(tag: string, children?: RemoteNode[]) {
  if (tag === 'gt-tag-chip') return [];
  if (selectionControls.has(tag)) return children?.filter((child) => child.tag !== 'option');
  return children;
}

export function isRemoteTextComponent(element: Element): boolean {
  return textControls.has(element.localName);
}

export function remoteSelectSlots(node?: RemoteNode) {
  return (node?.children ?? [])
    .filter(
      (child) => typeof child.props?.slot === 'string' && child.props.slot.startsWith('option-')
    )
    .map((child) => `${child.id}:${child.props!.slot}`)
    .join(',');
}

function updateProperty(element: HTMLElement, name: string, value: unknown, previous: unknown) {
  if (Object.is(value, previous)) return;
  if (
    value &&
    previous &&
    typeof value === 'object' &&
    typeof previous === 'object' &&
    JSON.stringify(value) === JSON.stringify(previous)
  )
    return;
  const control = element as unknown as Record<string, unknown>;
  let initial = defaults.get(element);
  if (!initial) defaults.set(element, (initial = new Map()));
  if (!initial.has(name)) initial.set(name, control[name]);
  const next = value === undefined ? initial.get(name) : value;
  if (control[name] !== next) control[name] = next;
}

function properties(node: RemoteNode | undefined, tag: string) {
  const result = new Map<string, unknown>();
  for (const [key, value] of Object.entries(node?.props ?? {})) {
    const prop = remoteComponentProperty(tag, key);
    if (prop) {
      const converted = remotePropValue(prop.shape, value);
      result.set(
        prop.name,
        prop.shape.kind === 'string' && converted !== null ? String(converted) : converted
      );
    }
  }
  // The actual URL stays in the validated tree. The host opens it through its external-link service.
  if (tag === 'gt-link' && result.has('href')) result.set('href', result.get('href') ? '#' : '');
  if (tag === 'gt-input' && result.has('type') && !inputTypes.has(String(result.get('type'))))
    result.set('type', 'text');
  if (selectionControls.has(tag)) {
    const key = tag === 'gt-tabs' ? 'items' : 'options';
    if (!result.has(key)) result.set(key, options(node));
  }
  if (tag === 'gt-tag-chip' && node && node.tag !== tag) {
    result.set('label', String(node.props?.label ?? nodeText(node)));
    if (!result.has('subtle')) result.set('subtle', true);
  }
  return result;
}

export function updateRemoteComponent(
  element: HTMLElement,
  node: RemoteNode,
  previous: RemoteNode | undefined,
  composing: boolean
) {
  const tag = element.localName;
  const old = previous ? properties(previous, tag) : new Map();
  const current = properties(node, tag);
  for (const name of new Set([...old.keys(), ...current.keys()])) {
    if (name === 'anchor' || (name === 'value' && composing)) continue;
    updateProperty(element, name, current.get(name), old.get(name));
  }

  if (selectionControls.has(tag) || textControls.has(tag)) {
    const label = String(
      node.props?.['aria-label'] ??
        element.closest('label')?.firstElementChild?.textContent?.trim() ??
        ''
    );
    if (label && element.getAttribute('aria-label') !== label)
      element.setAttribute('aria-label', label);
  }
}
