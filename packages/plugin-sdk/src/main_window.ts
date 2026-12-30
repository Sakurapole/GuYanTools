import {
  applyRemoteFrame,
  validateRemoteInput,
  type RemoteEvent,
  type RemoteNode,
  type RemoteTree,
} from './remote_ui.js';

export type MainWindowEvent = Pick<RemoteEvent, 'nodeId' | 'bindingId' | 'value'> & {
  name: 'click' | 'input' | 'change';
};

export interface MainWindowCommandInput {
  extensionId: string;
  event: MainWindowEvent;
}

export interface MainWindowContent {
  root: RemoteNode;
}

export type PluginMainWindowAnchor =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center-left'
  | 'center'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export type PluginMainWindowPosition =
  | {
      mode?: 'anchor';
      anchor: PluginMainWindowAnchor;
      offset?: { x?: number; y?: number };
    }
  | {
      mode: 'absolute';
      x: number;
      y: number;
    };

const MAIN_WINDOW_ANCHORS = new Set<PluginMainWindowAnchor>([
  'top-left',
  'top-center',
  'top-right',
  'center-left',
  'center',
  'center-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]);
const MAIN_WINDOW_COORDINATE_LIMIT = 32768;

function validCoordinate(value: unknown) {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= -MAIN_WINDOW_COORDINATE_LIMIT &&
    value <= MAIN_WINDOW_COORDINATE_LIMIT
  );
}

function validObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function validateMainWindowPosition(
  value: unknown
): asserts value is PluginMainWindowPosition {
  if (!validObject(value)) throw new Error('PLUGIN_MAIN_WINDOW_POSITION_INVALID');
  const keys = Object.keys(value);
  if (value.mode === 'absolute') {
    if (
      keys.some((key) => !['mode', 'x', 'y'].includes(key)) ||
      keys.length !== 3 ||
      !validCoordinate(value.x) ||
      !validCoordinate(value.y)
    )
      throw new Error('PLUGIN_MAIN_WINDOW_POSITION_INVALID');
    return;
  }

  if (
    (value.mode !== undefined && value.mode !== 'anchor') ||
    keys.some((key) => !['mode', 'anchor', 'offset'].includes(key)) ||
    typeof value.anchor !== 'string' ||
    !MAIN_WINDOW_ANCHORS.has(value.anchor as PluginMainWindowAnchor)
  )
    throw new Error('PLUGIN_MAIN_WINDOW_POSITION_INVALID');
  if (value.offset !== undefined) {
    if (
      !validObject(value.offset) ||
      Object.keys(value.offset).some((key) => !['x', 'y'].includes(key))
    )
      throw new Error('PLUGIN_MAIN_WINDOW_POSITION_INVALID');
    if (
      (value.offset.x !== undefined && !validCoordinate(value.offset.x)) ||
      (value.offset.y !== undefined && !validCoordinate(value.offset.y))
    )
      throw new Error('PLUGIN_MAIN_WINDOW_POSITION_INVALID');
  }
}

export function isMainWindowIcon(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value);
}

// A main-window contribution has no separate asset or worker session. All
// event bindings must already be present in the approved manifest.
export function mainWindowTree(content: MainWindowContent, declared?: RemoteTree): RemoteTree {
  if (!content || typeof content !== 'object' || Object.keys(content).some((key) => key !== 'root'))
    throw new Error('PLUGIN_MAIN_WINDOW_CONTENT_INVALID');
  const tree = applyRemoteFrame(undefined, {
    type: 'snapshot',
    sessionId: 'main-window',
    revision: 1,
    root: content.root,
  });
  let count = 0;
  function visit(node: RemoteNode) {
    if (
      ++count > 64 ||
      ['img', 'gt-image', 'form'].includes(node.tag) ||
      node.props?.type === 'password' ||
      node.props?.src !== undefined
    )
      throw new Error('PLUGIN_MAIN_WINDOW_CONTENT_INVALID');
    for (const [name, bindingId] of Object.entries(node.events ?? {})) {
      if (!['click', 'input', 'change'].includes(name))
        throw new Error('PLUGIN_MAIN_WINDOW_EVENT_INVALID');
      if (declared)
        validateRemoteInput(
          {
            type: 'event',
            sessionId: 'main-window',
            sequence: 1,
            nodeId: node.id,
            name,
            bindingId,
          },
          declared
        );
    }
    node.children?.forEach(visit);
  }
  visit(tree.root);
  return tree;
}

export function validateMainWindowEvent(
  input: unknown,
  tree: RemoteTree
): asserts input is MainWindowEvent {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !['nodeId', 'bindingId', 'name', 'value'].includes(key))
  )
    throw new Error('PLUGIN_MAIN_WINDOW_EVENT_INVALID');
  validateRemoteInput({ ...input, type: 'event', sessionId: 'main-window', sequence: 1 }, tree);
}
