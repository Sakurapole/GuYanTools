import { remoteComponents } from './generated/remote_components.js';
import { motionCanvas } from './remote_motion.js';
import {
  isRemoteData,
  matchesRemoteShape,
  projectRemoteDetail,
  type RemoteComponentContract,
  type RemoteComponentProperty,
  type RemoteData,
} from './remote_component_schema.js';

export type RemoteComponentTag = keyof typeof remoteComponents;
export const REMOTE_COMPONENT_TAGS = Object.freeze(
  Object.keys(remoteComponents) as RemoteComponentTag[]
);
export const REMOTE_COMPONENT_EVENTS = Object.freeze([
  ...new Set(REMOTE_COMPONENT_TAGS.flatMap((tag) => Object.keys(remoteComponents[tag].events))),
]);

export function remoteComponentTag(tag: string): RemoteComponentTag | undefined {
  if (tag === 'gt-tag' || tag === 'gt-badge') return 'gt-tag-chip';
  return Object.hasOwn(remoteComponents, tag) ? (tag as RemoteComponentTag) : undefined;
}

export function remoteComponentContract(tag: string): RemoteComponentContract | undefined {
  // Host-owned canvas is a protocol primitive, separate from generated UI-core elements.
  if (tag === 'gt-motion-canvas') return motionCanvas;
  const resolved = remoteComponentTag(tag);
  return resolved ? remoteComponents[resolved] : undefined;
}

const properties = new Map(
  REMOTE_COMPONENT_TAGS.map((tag) => {
    const entries = new Map<string, RemoteComponentProperty & { name: string }>();
    for (const [name, property] of Object.entries(remoteComponentContract(tag)!.props)) {
      const entry = { ...property, name };
      entries.set(name, entry);
      entries.set(
        property.attribute ?? name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()),
        entry
      );
    }
    return [tag, entries];
  })
);

export function remoteComponentProperty(tag: string, key: string) {
  if (tag === 'gt-motion-canvas' && Object.hasOwn(motionCanvas.props, key))
    return { ...motionCanvas.props[key], name: key };
  const resolved = remoteComponentTag(tag);
  return resolved ? properties.get(resolved)?.get(key) : undefined;
}

export function remoteComponentEvent(tag: string, name: string) {
  const events = remoteComponentContract(tag)?.events;
  return events && Object.hasOwn(events, name) ? events[name] : undefined;
}

export function remoteComponentCall(tag: string, name: string, args: unknown) {
  const calls = remoteComponentContract(tag)?.calls;
  if (!calls || !Object.hasOwn(calls, name)) return false;
  return matchesRemoteShape(calls[name], args);
}

export function remoteComponentDetail(tag: string, name: string, payload: unknown) {
  const shape = remoteComponentEvent(tag, name);
  if (!shape) return;
  const detail = projectRemoteDetail(shape, payload);
  if (!matchesRemoteShape(shape, detail)) return;
  if (detail !== undefined && new TextEncoder().encode(JSON.stringify(detail)).byteLength > 16384)
    return;
  return detail === undefined ? {} : { detail: detail as RemoteData };
}

/** Copy reactive values before structured clone. Reading fields also tracks Vue dependencies. */
export function copyRemoteData(value: unknown): RemoteData | undefined {
  if (!isRemoteData(value)) return;
  function copy(item: RemoteData): RemoteData {
    if (Array.isArray(item)) return item.map(copy);
    if (item !== null && typeof item === 'object')
      return Object.fromEntries(Object.entries(item).map(([key, field]) => [key, copy(field)]));
    return item;
  }
  return copy(value);
}
