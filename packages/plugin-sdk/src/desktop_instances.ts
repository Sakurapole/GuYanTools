export type PluginDesktopWidgetRender = 'native' | 'remote' | 'declarative' | 'card';

/** A bounded view drawn by the desktop engine. Actions are declared in the manifest only. */
export interface PluginDesktopCardView {
  value?: string;
  message?: string;
  body?: string;
  progress?: number;
  rows?: Array<{ label: string; value: string; progress?: number }>;
  /** Ask the host for a new dataCommandId result while expanded and visible. */
  refreshAfterMs?: number;
}
export interface PluginDesktopCard {
  initial?: PluginDesktopCardView;
  actions?: Array<{ id: string; label: string }>;
  /** One user-editable field stored separately for each card. */
  textLabel?: string;
}
export interface PluginDesktopBounds {
  /** Logical pixels relative to the work area of this instance's display. */
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface PluginDesktopAppearance {
  /** Omit to preserve the current value, null to return to the palette. */
  customColor?: string | null;
  opacity?: number;
  radius?: number;
  border?: boolean;
}
export interface PluginDesktopInstance {
  widgetId: string;
  instanceId: string;
  render: Exclude<PluginDesktopWidgetRender, 'native'>;
  title: string;
  bounds: PluginDesktopBounds;
  visible: boolean;
  active: boolean;
  locked: boolean;
  folded: boolean;
  clickThrough: boolean;
  appearance?: PluginDesktopAppearance;
  text?: string;
}
export interface PluginDesktopPatch {
  bounds?: Partial<PluginDesktopBounds>;
  visible?: boolean;
  clickThrough?: boolean;
  /** The following properties are only available on shared native cards. */
  title?: string;
  text?: string;
  folded?: boolean;
  locked?: boolean;
  appearance?: PluginDesktopAppearance;
}
export interface PluginDesktopCardContext extends PluginDesktopInstance {
  trigger: 'load' | 'action';
  action?: string;
}
export interface PluginDesktopChange {
  widgetId: string;
  instanceId: string;
  kind: 'created' | 'updated' | 'removed';
}
export type PluginDesktopRequest =
  | { op: 'list' }
  | { op: 'get' | 'unpin' | 'refresh'; instanceId: string }
  | { op: 'pin'; widgetId: string }
  | { op: 'update'; instanceId: string; patch: PluginDesktopPatch }
  | { op: 'publish'; instanceId: string; view: PluginDesktopCardView };

/** Only this installation's own instances in the current workspace. */
export interface PluginDesktopApi {
  list(): Promise<PluginDesktopInstance[]>;
  get(instanceId: string): Promise<PluginDesktopInstance>;
  publish(instanceId: string, view: PluginDesktopCardView): Promise<void>;
  refresh(instanceId: string): Promise<void>;
  onChanged(listener: (change: PluginDesktopChange) => void): () => void;
  /** Pin, unpin and layout operations require desktop.instances.manage. */
  pin(widgetId: string): Promise<PluginDesktopInstance>;
  unpin(instanceId: string): Promise<void>;
  update(instanceId: string, patch: PluginDesktopPatch): Promise<PluginDesktopInstance>;
  setBounds(
    instanceId: string,
    bounds: Partial<PluginDesktopBounds>
  ): Promise<PluginDesktopInstance>;
  setAppearance(
    instanceId: string,
    appearance: PluginDesktopAppearance
  ): Promise<PluginDesktopInstance>;
  setVisible(instanceId: string, visible: boolean): Promise<PluginDesktopInstance>;
}

function fields(v: unknown, keys: string[]): v is Record<string, unknown> {
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).every((k) => keys.includes(k))
  );
}
function text(v: unknown, max: number) {
  return typeof v === 'string' && v.length <= max * 2 && [...v].length <= max && !v.includes('\0');
}
function label(v: unknown, max: number) {
  return text(v, max) && !!String(v).trim() && !/\p{Cc}/u.test(String(v));
}
function range(n: unknown, from: number, to: number) {
  return typeof n === 'number' && Number.isInteger(n) && n >= from && n <= to;
}
export function isDesktopCardView(v: unknown): v is PluginDesktopCardView {
  return (
    fields(v, ['value', 'message', 'body', 'progress', 'rows', 'refreshAfterMs']) &&
    (v.value === undefined || text(v.value, 64)) &&
    (v.message === undefined || text(v.message, 256)) &&
    (v.body === undefined || text(v.body, 3000)) &&
    (v.progress === undefined || range(v.progress, 0, 100)) &&
    (v.refreshAfterMs === undefined || range(v.refreshAfterMs, 1000, 86400000)) &&
    (v.rows === undefined ||
      (Array.isArray(v.rows) &&
        v.rows.length <= 6 &&
        v.rows.every(
          (r) =>
            fields(r, ['label', 'value', 'progress']) &&
            text(r.label, 64) &&
            text(r.value, 128) &&
            (r.progress === undefined || range(r.progress, 0, 100))
        )))
  );
}
export function isDesktopCard(v: unknown): v is PluginDesktopCard {
  if (!fields(v, ['initial', 'actions', 'textLabel'])) return false;
  if (v.initial !== undefined && !isDesktopCardView(v.initial)) return false;
  if (v.textLabel !== undefined && !label(v.textLabel, 32)) return false;
  if (v.actions === undefined) return true;
  if (!Array.isArray(v.actions) || !v.actions.length || v.actions.length > 3) return false;
  const ids = new Set();
  for (const a of v.actions) {
    if (
      !fields(a, ['id', 'label']) ||
      typeof a.id !== 'string' ||
      !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(a.id) ||
      ids.has(a.id) ||
      !label(a.label, 24)
    )
      return false;
    ids.add(a.id);
  }
  return true;
}

function validPatch(p: unknown): p is PluginDesktopPatch {
  if (
    !fields(p, [
      'title',
      'text',
      'visible',
      'clickThrough',
      'folded',
      'locked',
      'bounds',
      'appearance',
    ]) ||
    !Object.keys(p).length
  )
    return false;
  if (p.title !== undefined && !label(p.title, 32)) return false;
  if (p.text !== undefined && !text(p.text, 1500)) return false;
  if (
    ['visible', 'clickThrough', 'folded', 'locked'].some(
      (k) => p[k] !== undefined && typeof p[k] !== 'boolean'
    )
  )
    return false;
  const b = p.bounds,
    a = p.appearance;
  if (
    b !== undefined &&
    (!fields(b, ['x', 'y', 'width', 'height']) ||
      !Object.keys(b).length ||
      !Object.entries(b).every(([key, n]) =>
        key === 'width'
          ? range(n, 1, 1600)
          : key === 'height'
            ? range(n, 1, 1200)
            : range(n, 0, 131072)
      ))
  )
    return false;
  if (
    a !== undefined &&
    (!fields(a, ['customColor', 'opacity', 'radius', 'border']) ||
      !Object.keys(a).length ||
      (a.customColor != null &&
        (typeof a.customColor !== 'string' || !/^#[a-f\d]{6}$/i.test(a.customColor))) ||
      (a.opacity !== undefined && !range(a.opacity, 30, 100)) ||
      (a.radius !== undefined && !range(a.radius, 0, 30)) ||
      (a.border !== undefined && typeof a.border !== 'boolean'))
  )
    return false;
  return true;
}
export function isDesktopRequest(q: unknown): q is PluginDesktopRequest {
  if (!fields(q, ['op', 'widgetId', 'instanceId', 'patch', 'view'])) return false;
  if (q.op === 'list') return fields(q, ['op']);
  if (q.op === 'pin')
    return (
      fields(q, ['op', 'widgetId']) &&
      typeof q.widgetId === 'string' &&
      /^[a-z0-9][a-z0-9.-]{0,127}$/.test(q.widgetId)
    );
  if (typeof q.instanceId !== 'string' || !/^[a-zA-Z0-9._:-]{1,160}$/.test(q.instanceId))
    return false;
  if (q.op === 'update') return fields(q, ['op', 'instanceId', 'patch']) && validPatch(q.patch);
  if (q.op === 'publish')
    return fields(q, ['op', 'instanceId', 'view']) && isDesktopCardView(q.view);
  return (
    (q.op === 'get' || q.op === 'unpin' || q.op === 'refresh') && fields(q, ['op', 'instanceId'])
  );
}

export function managesDesktopInstances(q: PluginDesktopRequest) {
  return q.op === 'pin' || q.op === 'unpin' || q.op === 'update';
}
