/** Remote UI v1. Only the host can issue a session. All values cross structured clone. */
export type RemoteValue = string | number | boolean;
export type RemoteEventType =
  'click' | 'input' | 'change' | 'keydown' | 'focus' | 'blur' | 'submit';
export interface RemoteNode {
  id: number;
  tag: string;
  text?: string;
  props?: Record<string, RemoteValue>;
  events?: Partial<Record<RemoteEventType, number>>;
  children?: RemoteNode[];
}
export type RemoteOperation =
  | { op: 'setText'; nodeId: number; value: string }
  | { op: 'setProperty'; nodeId: number; name: string; value: RemoteValue | null }
  | { op: 'bind'; nodeId: number; name: RemoteEventType; bindingId: number | null }
  | { op: 'insert'; parentId: number; index: number; node: RemoteNode }
  | { op: 'move'; nodeId: number; parentId: number; index: number }
  | { op: 'remove'; nodeId: number };
export interface RemoteSize {
  width: number;
  height: number;
  colSpan: number;
  rowSpan: number;
}
export interface RemoteMountInput extends RemoteSize {
  pluginId: string;
  widgetId: string;
  instanceId: string;
}
export interface RemoteContext extends RemoteMountInput {
  sessionId: string;
  visible: boolean;
  interactive: boolean;
  theme: 'light' | 'dark';
  locale: string;
}
export interface RemoteEvent {
  type: 'event';
  sessionId: string;
  nodeId: number;
  bindingId: number;
  sequence: number;
  name: RemoteEventType;
  value?: RemoteValue;
  key?: string;
}
export type RemoteInput =
  | RemoteEvent
  | ({ type: 'resize'; sessionId: string } & RemoteSize)
  | { type: 'visibility'; sessionId: string; visible: boolean; interactive: boolean }
  | { type: 'ack' | 'resync'; sessionId: string; revision: number }
  | { type: 'dispose'; sessionId: string };
export type RemoteHostMessage = RemoteInput | ({ type: 'mount'; version: 1 } & RemoteContext);
export type RemoteFrame =
  | { type: 'snapshot'; sessionId: string; revision: number; root: RemoteNode; css?: string }
  | {
      type: 'patch';
      sessionId: string;
      revision: number;
      baseRevision: number;
      operations: RemoteOperation[];
    }
  | { type: 'error'; sessionId: string; message: string };
export interface RemoteHostApi {
  mountRemoteWidget(input: RemoteMountInput): Promise<string>;
  sendRemoteWidget(message: RemoteInput): Promise<void>;
  onRemoteWidgetFrame(callback: (frame: RemoteFrame) => void): () => void;
  readRemoteWidgetAsset(
    sessionId: string,
    asset: string
  ): Promise<{ mime: string; bytes: Uint8Array }>;
}
export interface RemoteWorkerApi {
  onMessage(listener: (message: RemoteHostMessage) => void): () => void;
  send(frame: RemoteFrame): Promise<void>;
}
export const REMOTE_UI_LIMITS = {
  nodes: 1024,
  depth: 32,
  snapshotBytes: 262144,
  patchBytes: 65536,
  inFlight: 2,
  batchesPerSecond: 30,
} as const;

export interface RemoteTree {
  root: RemoteNode;
  revision: number;
  css: string;
}

// This module also runs in the sandbox preload. It must not depend on Node or a DOM parser.
const elements = new Set([
  '#text',
  '#comment',
  'div',
  'main',
  'section',
  'article',
  'header',
  'footer',
  'aside',
  'nav',
  'strong',
  'b',
  'em',
  'i',
  'small',
  'label',
  'p',
  'span',
  'h1',
  'h2',
  'h3',
  'h4',
  'time',
  'img',
  'button',
  'input',
  'textarea',
  'select',
  'option',
  'progress',
  'meter',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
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
  'gt-card',
  'gt-button',
  'gt-icon-button',
  'gt-icon',
  'gt-image',
  'gt-slider',
  'gt-progress',
  'gt-input',
  'gt-switch',
  'gt-checkbox',
  'gt-select',
  'gt-tag',
  'gt-badge',
]);
const props = new Set([
  'class',
  'style',
  'title',
  'role',
  'lang',
  'dir',
  'hidden',
  'tabindex',
  'tabIndex',
  'disabled',
  'type',
  'value',
  'placeholder',
  'checked',
  'selected',
  'multiple',
  'readonly',
  'readOnly',
  'required',
  'name',
  'min',
  'max',
  'step',
  'maxLength',
  'maxlength',
  'rows',
  'cols',
  'alt',
  'src',
  'width',
  'height',
  'viewBox',
  'xmlns',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'fill-rule',
  'clip-rule',
  'opacity',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'transform',
  'points',
  'd',
  'preserveAspectRatio',
  'icon',
  'variant',
  'size',
  'color',
  'loading',
  'label',
  'progressRate',
  'progress-rate',
  'modelValue',
  'model-value',
  'progressFor',
  'progress-for',
]);
const eventTypes = new Set<RemoteEventType>([
  'click',
  'input',
  'change',
  'keydown',
  'blur',
  'focus',
  'submit',
]);
function requireValid(test: unknown, reason: string): asserts test {
  if (!test) throw new Error('REMOTE_UI_INVALID: ' + reason);
}
function record(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}
function shape(value: unknown, fields: string) {
  requireValid(
    record(value) && Object.keys(value).every((key) => fields.split(' ').includes(key)),
    'unexpected field'
  );
}
function integer(v: unknown, min = 1): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min;
}
function scalar(v: unknown): v is RemoteValue {
  return typeof v === 'string'
    ? v.length <= 8192
    : typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
}
function shortString(value: unknown, max: number) {
  return typeof value === 'string' && value.length <= max;
}
export function isRemoteAsset(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 512 &&
    /^asset:dist\/(?:[a-zA-Z0-9_-][\w.-]*\/)*[a-zA-Z0-9_-][\w.-]*\.(?:png|jpe?g|webp)$/i.test(value)
  );
}
/** There is no URL-bearing CSS in v1. Resources go through the session resource broker. */
export function validateRemoteCss(css: string, inline = false) {
  requireValid(shortString(css, inline ? 4096 : 65536), 'style length');
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
  requireValid(
    !/[\\\u0000<>]/.test(rules) &&
      !/(?:url|src|image|image-set|cross-fade|paint|element|expression)\s*\(|(?:javascript|data|https?|file):|:host|::slotted|::part|\bposition\s*:\s*fixed\b|\b(?:behavior|-moz-binding)\s*:|@(?!(?:container|keyframes|media|supports)\b)/i.test(
        rules
      ),
    'unsafe style'
  );
  requireValid(!inline || !/[{}@]/.test(rules), 'inline style');
}
function checkProp(tag: string, key: string, value: unknown) {
  requireValid(
    (props.has(key) || /^(?:aria|data)-[a-z0-9-]{1,48}$/.test(key)) && scalar(value),
    'property ' + key
  );
  if (key === 'src')
    requireValid((tag === 'img' || tag === 'gt-image') && isRemoteAsset(value), 'image source');
  if (key === 'style') {
    requireValid(typeof value === 'string', 'style');
    validateRemoteCss(value, true);
  }
  if (key === 'type' && tag === 'input')
    requireValid(
      ['text', 'number', 'search', 'range', 'radio', 'checkbox', 'email', 'password'].includes(
        String(value)
      ),
      'input type'
    );
  if (key === 'type' && tag === 'button') requireValid(value === 'button', 'button type');
  if (key === 'xmlns')
    requireValid(tag === 'svg' && value === 'http://www.w3.org/2000/svg', 'xmlns');
  if (key === 'icon')
    requireValid(typeof value === 'string' && /^[a-z0-9:_-]{1,80}$/i.test(value), 'icon');
  if (key === 'fill' || key === 'stroke' || key === 'color')
    requireValid(
      typeof value === 'string' &&
        /^[\w#.,%() -]{1,128}$/.test(value) &&
        !/(?:url|src)\s*\(/i.test(value),
      'paint'
    );
  if (key === 'd' || key === 'points')
    requireValid(typeof value === 'string' && /^[\sa-zA-Z0-9.,+-]*$/.test(value), 'path');
}
interface Location {
  node: RemoteNode;
  parent?: RemoteNode;
}
function indexTree(root: RemoteNode) {
  const ids = new Map<number, Location>();
  function visit(node: RemoteNode, depth: number, parent?: RemoteNode) {
    requireValid(
      depth <= REMOTE_UI_LIMITS.depth && ids.size < REMOTE_UI_LIMITS.nodes,
      'tree quota'
    );
    shape(node, 'id tag props text events children');
    requireValid(
      integer(node.id, 0) && !ids.has(node.id) && elements.has(node.tag),
      'node id or tag'
    );
    ids.set(node.id, { node, parent });
    if (node.text !== undefined) requireValid(shortString(node.text, 8192), 'text');
    if (node.props !== undefined) {
      requireValid(record(node.props) && Object.keys(node.props).length <= 64, 'props');
      for (const [key, value] of Object.entries(node.props)) checkProp(node.tag, key, value);
    }
    if (node.events !== undefined) {
      requireValid(record(node.events), 'events');
      for (const [name, id] of Object.entries(node.events))
        requireValid(eventTypes.has(name as RemoteEventType) && integer(id), 'event binding');
    }
    if (node.children !== undefined) {
      requireValid(
        Array.isArray(node.children) && node.children.length <= REMOTE_UI_LIMITS.nodes,
        'children'
      );
      requireValid(
        !node.children.length ||
          (!node.text && !['#text', '#comment', 'img', 'input', 'br', 'hr'].includes(node.tag)),
        'leaf children'
      );
      for (const child of node.children) visit(child, depth + 1, node);
    }
  }
  visit(root, 1);
  return ids;
}

function applyOperation(ids: Map<number, Location>, op: RemoteOperation) {
  const find = (id: number) => {
    const loc = ids.get(id);
    requireValid(loc, 'unknown node');
    return loc;
  };
  function removeIds(node: RemoteNode) {
    ids.delete(node.id);
    node.children?.forEach(removeIds);
  }
  function detach(loc: Location) {
    requireValid(loc.parent?.children, 'root operation');
    loc.parent.children.splice(loc.parent.children.indexOf(loc.node), 1);
  }
  function place(node: RemoteNode, parent: RemoteNode, index: number) {
    const list = (parent.children ??= []);
    requireValid(integer(index, 0) && index <= list.length, 'index');
    list.splice(index, 0, node);
    parent.text = undefined;
  }
  requireValid(record(op), 'operation');
  if (op.op === 'insert') {
    shape(op, 'op parentId index node');
    const parent = find(op.parentId).node;
    const added = indexTree(op.node);
    requireValid(ids.size + added.size <= REMOTE_UI_LIMITS.nodes, 'nodes');
    for (const [id, loc] of added) {
      requireValid(!ids.has(id), 'duplicate id');
      ids.set(id, loc);
    }
    added.get(op.node.id)!.parent = parent;
    place(op.node, parent, op.index);
    return;
  }
  const loc = find(op.nodeId),
    node = loc.node;
  switch (op.op) {
    case 'setText':
      shape(op, 'op nodeId value');
      requireValid(shortString(op.value, 8192), 'text');
      node.children?.forEach(removeIds);
      delete node.children;
      node.text = op.value;
      break;
    case 'setProperty': {
      shape(op, 'op nodeId name value');
      requireValid(
        typeof op.name === 'string' &&
          (props.has(op.name) || /^(?:aria|data)-[a-z0-9-]{1,48}$/.test(op.name)),
        'prop name'
      );
      if (op.value === null) delete node.props?.[op.name];
      else {
        checkProp(node.tag, op.name, op.value);
        (node.props ??= {})[op.name] = op.value;
      }
      break;
    }
    case 'bind':
      shape(op, 'op nodeId name bindingId');
      requireValid(eventTypes.has(op.name), 'binding name');
      if (op.bindingId === null) delete node.events?.[op.name];
      else {
        requireValid(integer(op.bindingId), 'binding id');
        (node.events ??= {})[op.name] = op.bindingId;
      }
      break;
    case 'move': {
      shape(op, 'op nodeId parentId index');
      const parent = find(op.parentId);
      for (let p: Location | undefined = parent; p; p = p.parent ? ids.get(p.parent.id) : undefined)
        requireValid(p !== loc, 'cycle');
      detach(loc);
      loc.parent = parent.node;
      place(node, parent.node, op.index);
      break;
    }
    case 'remove':
      shape(op, 'op nodeId');
      detach(loc);
      removeIds(node);
      break;
    default:
      throw new Error('REMOTE_UI_INVALID: operation');
  }
}
function validSession(value: unknown) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}
function sizeOf(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}
/** Commit only a complete, validated revision. An invalid batch cannot mutate the retained frame. */
export function applyRemoteFrame(
  previous: RemoteTree | undefined,
  frame: Exclude<RemoteFrame, { type: 'error' }>
): RemoteTree {
  requireValid(
    record(frame) &&
      validSession(frame.sessionId) &&
      integer(frame.revision) &&
      frame.revision > (previous?.revision ?? 0),
    'revision'
  );
  if (frame.type === 'snapshot') {
    shape(frame, 'type sessionId revision root css');
    requireValid(sizeOf(frame) <= REMOTE_UI_LIMITS.snapshotBytes, 'snapshot quota');
    const css = frame.css ?? '';
    validateRemoteCss(css);
    indexTree(frame.root);
    return { root: structuredClone(frame.root), css, revision: frame.revision };
  }
  shape(frame, 'type sessionId revision baseRevision operations');
  requireValid(
    frame.type === 'patch' &&
      previous &&
      previous.revision === frame.baseRevision &&
      frame.revision === frame.baseRevision + 1,
    'base revision'
  );
  requireValid(
    Array.isArray(frame.operations) &&
      frame.operations.length > 0 &&
      frame.operations.length <= 1024 &&
      sizeOf(frame) <= REMOTE_UI_LIMITS.patchBytes,
    'patch quota'
  );
  const root = structuredClone(previous.root),
    ids = indexTree(root);
  for (const op of structuredClone(frame.operations)) applyOperation(ids, op);
  indexTree(root);
  requireValid(
    sizeOf(root) + sizeOf(previous.css) <= REMOTE_UI_LIMITS.snapshotBytes,
    'retained tree quota'
  );
  return { root, revision: frame.revision, css: previous.css };
}
export function validateRemoteInput(
  input: unknown,
  tree?: RemoteTree
): asserts input is RemoteInput {
  requireValid(record(input) && validSession(input.sessionId), 'input');
  const msg = input as unknown as RemoteInput;
  switch (msg.type) {
    case 'event': {
      shape(msg, 'type sessionId nodeId bindingId name sequence value key');
      requireValid(
        eventTypes.has(msg.name) &&
          integer(msg.sequence) &&
          integer(msg.nodeId, 0) &&
          integer(msg.bindingId),
        'event'
      );
      requireValid(msg.value === undefined || scalar(msg.value), 'input value');
      requireValid(
        msg.key === undefined || (msg.name === 'keydown' && shortString(msg.key, 64)),
        'key'
      );
      if (tree)
        requireValid(
          indexTree(tree.root).get(msg.nodeId)?.node.events?.[msg.name] === msg.bindingId,
          'inactive binding'
        );
      break;
    }
    case 'resize':
      shape(msg, 'type sessionId width height colSpan rowSpan');
      requireValid(
        [msg.width, msg.height].every((v) => Number.isFinite(v) && v >= 0 && v <= 32768) &&
          [msg.colSpan, msg.rowSpan].every((v) => integer(v) && v <= 12),
        'size'
      );
      break;
    case 'visibility':
      shape(msg, 'type sessionId visible interactive');
      requireValid(
        typeof msg.visible === 'boolean' && typeof msg.interactive === 'boolean',
        'visibility'
      );
      break;
    case 'ack':
    case 'resync':
      shape(msg, 'type sessionId revision');
      requireValid(integer(msg.revision, 0), 'ack');
      break;
    case 'dispose':
      shape(msg, 'type sessionId');
      break;
    default:
      throw new Error('REMOTE_UI_INVALID: input type');
  }
}
