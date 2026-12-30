export interface PluginWidgetSize {
  colSpan: number;
  rowSpan: number;
}

export interface PluginWidgetAction {
  id: string;
  label: string;
  commandId: string;
}

interface WidgetBase {
  id: string;
  title: string;
  description?: string;
  /** Page opened when navigating from this widget. */
  pageId?: string;
  /** Standalone plugin window to open from this card. */
  windowId?: string;
  layout?: 'responsive' | 'fixed';
  minSize?: PluginWidgetSize;
  maxSize?: PluginWidgetSize;
  size?: PluginWidgetSize;
  responsiveSizes?: Partial<Record<'narrow' | 'standard' | 'wide', PluginWidgetSize>>;
}

interface WidgetCommands {
  actions?: PluginWidgetAction[];
  /** Read-only command, called when a card is displayed or refreshed. */
  dataCommandId?: string;
  /** Runs only on explicit user interaction. */
  actionId?: string;
  actionLabel?: string;
  /** 24 × 24 SVG path for a centered icon button with its label below. */
  actionIconPath?: string;
}

export type PluginWidgetContribution = WidgetBase &
  (
    | (WidgetCommands & {
        target?: 'home' | 'sidebar' | 'settings';
        render?: 'declarative';
        entry?: never;
        remoteUiVersion?: never;
      })
    | (WidgetCommands & {
        target?: 'home';
        render: 'custom';
        actionIconPath?: never;
        /** Package-relative HTML document for the sandboxed view. */
        entry: string;
        remoteUiVersion?: never;
      })
    | ({ [K in keyof WidgetCommands]?: never } & {
        target: 'home';
        render: 'remote';
        remoteUiVersion: 1;
        /** Worker module path; a logical bundle key for pooled workers. */
        entry: string;
      })
  );

export interface PluginWidgetContext extends PluginWidgetSize {
  widgetId: string;
  instanceId: string;
  trigger: 'load' | 'action';
  actionId?: string;
}

export interface PluginWidgetView {
  value?: string | number;
  message?: string;
  /** Percentage in the range 0–100. */
  progress?: number;
  rows?: { label: string; value: string | number }[];
}

export function resolvePluginWidgetSizes(widget: PluginWidgetContribution) {
  const fallback = widget.size ?? { colSpan: 4, rowSpan: 2 };
  const profiles =
    widget.layout === 'fixed'
      ? {}
      : (widget.responsiveSizes ??
        (widget.size
          ? {}
          : {
              narrow: { colSpan: 2, rowSpan: 2 },
              wide: { colSpan: 4, rowSpan: 3 },
            }));
  return {
    narrow: { ...(profiles.narrow ?? fallback) },
    standard: { ...(profiles.standard ?? fallback) },
    wide: { ...(profiles.wide ?? fallback) },
  };
}

export function isPluginWidgetSizeAllowed(
  widget: PluginWidgetContribution,
  size: PluginWidgetSize
) {
  if (!validSpan(size)) return false;
  return (['colSpan', 'rowSpan'] as const).every(
    (axis) =>
      size[axis] >= (widget.minSize?.[axis] ?? 1) &&
      size[axis] <= (widget.maxSize?.[axis] ?? 12) &&
      (widget.layout !== 'fixed' || size[axis] === widget.size?.[axis])
  );
}

export function isPluginWidgetEntry(value: unknown): value is string {
  return typeof value === 'string' && /\.html?$/i.test(value) && isPackagePath(value);
}

export function isRemoteWidgetEntry(value: unknown): value is string {
  return typeof value === 'string' && value.endsWith('.js') && isPackagePath(value);
}

function isPackagePath(value: string) {
  const relative = value.startsWith('./') ? value.slice(2) : value;
  return relative
    .split('/')
    .every(
      (part) =>
        part && part.trim() === part && !part.endsWith('.') && !/[\x5c:?#%\x00-\x1f]/.test(part)
    );
}

export const POOLED_WORKER_ENTRY = 'dist/worker.js';
export const POOLED_HOST_RANGE = /^(?:>=|\^|~)?1\.2\.0$/;

interface WorkerManifest {
  id?: string;
  runtime?: string;
  schemaVersion?: string;
  workerRuntime?: string;
  executionApiVersion?: unknown;
  isolation?: unknown;
  hostVersionRange?: string;
  permissions?: readonly string[];
  entry?: { worker?: unknown; ui?: unknown };
  contributes?: { widgets?: PluginWidgetContribution[]; pages?: readonly unknown[] };
}

/** The execution protocol and Remote UI node protocol are independently versioned. */
export function validateWorkerProtocol(manifest: WorkerManifest) {
  if (manifest.workerRuntime !== 'pooled') {
    if (manifest.workerRuntime !== undefined && manifest.workerRuntime !== 'browser')
      throw new Error('PLUGIN_RUNTIME_INVALID: unsupported workerRuntime');
    if (manifest.executionApiVersion !== undefined)
      throw new Error('PLUGIN_RUNTIME_INVALID: executionApiVersion requires pooled workerRuntime');
    return;
  }
  if (
    manifest.permissions !== undefined &&
    (!Array.isArray(manifest.permissions) ||
      manifest.permissions.some((permission) => typeof permission !== 'string'))
  )
    throw new Error('PLUGIN_PERMISSION_INVALID: expected permissions array');
  if (manifest.isolation !== undefined)
    throw new Error('PLUGIN_RUNTIME_INVALID: pooled isolation is chosen by the host');
  if (manifest.runtime !== 'worker' && manifest.runtime !== 'hybrid')
    throw new Error('PLUGIN_RUNTIME_INVALID: pooled requires worker or hybrid runtime');
  if (manifest.schemaVersion !== '1.1' || manifest.executionApiVersion !== 1)
    throw new Error(
      'PLUGIN_RUNTIME_INVALID: pooled requires schemaVersion 1.1 and executionApiVersion 1'
    );
  if (
    typeof manifest.hostVersionRange !== 'string' ||
    !POOLED_HOST_RANGE.test(manifest.hostVersionRange)
  )
    throw new Error('PLUGIN_HOST_VERSION_UNSUPPORTED: pooled requires hostVersionRange >=1.2.0');
  if (manifest.entry?.worker !== POOLED_WORKER_ENTRY || Object.keys(manifest.entry).length !== 1)
    throw new Error(
      'PLUGIN_ENTRY_INVALID: pooled requires only entry.worker = dist/worker.js, no entry.ui'
    );
  const pages = manifest.contributes?.pages ?? [];
  if (
    !Array.isArray(pages) ||
    pages.some(
      (page) =>
        !page ||
        typeof page.id !== 'string' ||
        !page.id.trim() ||
        typeof page.title !== 'string' ||
        !page.title.trim() ||
        page.entry !== undefined
    ) ||
    new Set(pages.map((page) => page.id)).size !== pages.length
  )
    throw new Error(
      'PLUGIN_CONTRIBUTION_INVALID: pooled pages require unique IDs, titles and no HTML entry'
    );
  if (pages.length && !manifest.permissions?.includes('ui.contribute'))
    throw new Error('PLUGIN_PERMISSION_INVALID: pooled pages require ui.contribute');
  for (const widget of manifest.contributes?.widgets ?? []) {
    if (widget.render === 'custom')
      throw new Error('PLUGIN_ENTRY_INVALID: pooled widgets.' + widget.id + ' cannot use HTML');
    if (
      widget.render === 'remote' &&
      (!isRemoteWidgetEntry(widget.entry) || !widget.entry.startsWith('dist/'))
    )
      throw new Error(
        'PLUGIN_ENTRY_INVALID: widgets.' + widget.id + ' requires a dist/ module key'
      );
  }
}

export const POOLED_BUNDLE_INDEX = 'dist/worker.bundle.json';

type DesktopContribution = import('./desktop_widgets.js').PluginDesktopWidgetContribution;

export function pooledWidgetMap(
  widgets: readonly (PluginWidgetContribution | DesktopContribution)[] = []
) {
  return Object.fromEntries(
    widgets
      .filter((widget) => widget.render === 'remote')
      .map((widget) => [widget.id, widget.entry!])
  );
}

/** Relative paths must be checked for symlinks by the caller before hashing. */
export async function verifyPooledBundleIndex(
  input: unknown,
  widgets: PluginWidgetContribution[] | undefined,
  sha256: (entry: string) => Promise<string>,
  desktopWidgets?: readonly DesktopContribution[]
) {
  const index = input as Record<string, unknown>;
  const record = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
  const expected = pooledWidgetMap(widgets);
  const modules = index?.widgets;
  const desktop = pooledWidgetMap(desktopWidgets);
  // Older indexes had only the home map. They can use the worker itself for desktop UI.
  const desktopModules = index?.desktopWidgets;
  const desktopMatches =
    desktopModules === undefined
      ? Object.values(desktop).every((entry) => entry === POOLED_WORKER_ENTRY)
      : record(desktopModules) &&
        Object.keys(desktopModules).length === Object.keys(desktop).length &&
        Object.entries(desktop).every(([id, entry]) => desktopModules[id] === entry);
  if (
    !desktopMatches ||
    !record(index) ||
    index.executionApiVersion !== 1 ||
    !record(modules) ||
    !record(index.assets) ||
    Object.keys(expected).length !== Object.keys(modules).length ||
    Object.entries(expected).some(([id, entry]) => modules[id] !== entry)
  )
    throw new Error('PLUGIN_BUNDLE_INVALID: widget module map or execution protocol mismatch');
  const check = async (entry: string, digest: unknown) => {
    if (
      typeof digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(digest) ||
      (await sha256(entry)) !== digest
    )
      throw new Error('PLUGIN_BUNDLE_INVALID: SHA-256 mismatch for ' + entry);
  };
  await check(POOLED_WORKER_ENTRY, index.workerSha256);
  for (const [entry, digest] of Object.entries(index.assets)) {
    if (!entry.startsWith('dist/assets/') || !isPackagePath(entry))
      throw new Error('PLUGIN_BUNDLE_INVALID: invalid asset path ' + entry);
    await check(entry, digest);
  }
}

/** Called after validateCommandBindings checks individual widget declarations. */
export function validateRemoteWidgetRuntime(manifest: WorkerManifest) {
  validateWorkerProtocol(manifest);
  if (manifest.workerRuntime === 'pooled') return;
  const widget = manifest.contributes?.widgets?.find((item) => item.render === 'remote');
  if (!widget) return;
  const label = manifest.id + ' widgets.' + widget.id;
  if (manifest.runtime !== 'worker' && manifest.runtime !== 'hybrid')
    throw new Error('PLUGIN_RUNTIME_INVALID: ' + label + ' requires worker or hybrid runtime');
  if (!isPluginWidgetEntry(manifest.entry?.worker))
    throw new Error('PLUGIN_ENTRY_INVALID: ' + label + ' requires package HTML entry.worker');
  if (manifest.runtime === 'hybrid' && !isPluginWidgetEntry(manifest.entry?.ui))
    throw new Error('PLUGIN_ENTRY_INVALID: ' + label + ' requires package HTML entry.ui');
}

function validSpan(size: PluginWidgetSize) {
  return [size?.colSpan, size?.rowSpan].every((n) => Number.isInteger(n) && n >= 1 && n <= 12);
}

/** Shared by the CLI build and the desktop manifest resolver. */
export function validateWidgetContributions(
  widgets: unknown,
  commandIds: ReadonlySet<string>,
  permissions: readonly string[] | undefined,
  pageIds?: ReadonlySet<string>,
  windowIds?: ReadonlySet<string>
): asserts widgets is PluginWidgetContribution[] | undefined {
  if (widgets === undefined) return;
  if (!Array.isArray(widgets))
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: widgets must be an array');
  const ids = new Set<string>();
  for (const widget of widgets as PluginWidgetContribution[]) {
    const invalid = (field: string): never => {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: widgets.' + widget?.id + ' invalid ' + field);
    };
    if (typeof widget?.id !== 'string' || !widget.id.trim() || ids.has(widget.id))
      invalid('or duplicate id');
    ids.add(widget.id);
    if (typeof widget.title !== 'string' || !widget.title.trim()) invalid('title');
    if (widget.description !== undefined && typeof widget.description !== 'string')
      invalid('description');
    if (widget.target !== undefined && !['home', 'sidebar', 'settings'].includes(widget.target))
      invalid('target');
    if (
      widget.render !== undefined &&
      widget.render !== 'remote' &&
      widget.render !== 'custom' &&
      widget.render !== 'declarative'
    )
      invalid('render');
    if (widget.render !== 'remote' && widget.remoteUiVersion !== undefined)
      invalid('remoteUiVersion');
    if (widget.render === 'remote') {
      if (widget.target !== 'home') invalid('target');
      if (widget.remoteUiVersion !== 1) invalid('remoteUiVersion');
      if (!isRemoteWidgetEntry(widget.entry)) invalid('entry');
      for (const field of [
        'dataCommandId',
        'actionId',
        'actionLabel',
        'actionIconPath',
        'actions',
      ] as const)
        if (widget[field] !== undefined) invalid(field);
    } else if (widget.render === 'custom') {
      if ((widget.target ?? 'home') !== 'home' || !isPluginWidgetEntry(widget.entry))
        invalid('entry');
      if (widget.actionIconPath !== undefined) invalid('actionIconPath');
    } else if (widget.entry !== undefined) invalid('entry');
    if (
      widget.actionIconPath !== undefined &&
      ((widget.target ?? 'home') !== 'home' ||
        typeof widget.actionIconPath !== 'string' ||
        !/^[Mm][A-Za-z0-9\s.,+-]{1,511}$/.test(widget.actionIconPath) ||
        !widget.actionId ||
        widget.actions !== undefined ||
        widget.dataCommandId !== undefined ||
        widget.pageId !== undefined ||
        widget.windowId !== undefined)
    )
      invalid('actionIconPath');
    if (
      widget.windowId !== undefined &&
      (typeof widget.windowId !== 'string' ||
        !widget.windowId.trim() ||
        (windowIds && !windowIds.has(widget.windowId)))
    )
      invalid('windowId');
    if (
      widget.pageId !== undefined &&
      (typeof widget.pageId !== 'string' ||
        !widget.pageId.trim() ||
        (pageIds && !pageIds.has(widget.pageId)))
    )
      invalid('pageId');
    if (widget.target && widget.target !== 'home') {
      if (widget.actions !== undefined) invalid('actions');
      continue;
    }
    if (!Array.isArray(permissions) || !permissions.includes('ui.contribute'))
      throw new Error(
        'PLUGIN_PERMISSION_INVALID: widgets.' + widget.id + ' home widgets require ui.contribute'
      );
    if (widget.layout !== undefined && !['fixed', 'responsive'].includes(widget.layout))
      invalid('layout');
    for (const field of ['size', 'minSize', 'maxSize'] as const) {
      if (widget[field] !== undefined && !validSpan(widget[field])) invalid(field);
    }
    if (widget.layout === 'fixed' && (!widget.size || widget.responsiveSizes !== undefined))
      invalid('fixed size');
    const sizes = widget.responsiveSizes;
    if (
      sizes !== undefined &&
      (!sizes ||
        typeof sizes !== 'object' ||
        Array.isArray(sizes) ||
        Object.entries(sizes).some(
          ([key, span]) => !['narrow', 'standard', 'wide'].includes(key) || !validSpan(span)
        ))
    )
      invalid('responsiveSizes');
    if (widget.size && !isPluginWidgetSizeAllowed(widget, widget.size)) invalid('size');
    if (
      Object.values(resolvePluginWidgetSizes(widget)).some(
        (size) => !isPluginWidgetSizeAllowed(widget, size)
      )
    )
      invalid('size bounds');
    if (
      widget.actionLabel !== undefined &&
      (!widget.actionId || typeof widget.actionLabel !== 'string' || !widget.actionLabel.trim())
    )
      invalid('actionLabel');
    const checkCommand = (id: string, field: string) => {
      if (typeof id !== 'string' || !id.trim() || !commandIds.has(id)) invalid(field);
      if (!permissions.includes('commands.execute'))
        throw new Error('PLUGIN_PERMISSION_INVALID: widget commands require commands.execute');
    };
    for (const field of ['dataCommandId', 'actionId'] as const) {
      if (widget[field] !== undefined) checkCommand(widget[field], field);
    }
    if (widget.actions !== undefined) {
      if (!Array.isArray(widget.actions)) invalid('actions');
      const seen = new Set<string>();
      for (const action of widget.actions) {
        if (
          !action ||
          typeof action !== 'object' ||
          Array.isArray(action) ||
          Object.keys(action).some((key) => !['id', 'label', 'commandId'].includes(key)) ||
          typeof action.id !== 'string' ||
          !action.id.trim() ||
          seen.has(action.id) ||
          typeof action.label !== 'string' ||
          !action.label.trim()
        )
          invalid('actions');
        seen.add(action.id);
        checkCommand(action.commandId, 'actions.commandId');
      }
    }
  }
}
