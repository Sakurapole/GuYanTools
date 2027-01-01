import type { AppAppearanceConfig } from './app_config';
import type { InstalledPluginRecord } from './plugin_host';

export const BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID = 'guyantools.desktop-widgets';

/** Internal runtime.desktop.visibility event. Older engines only send showing. */
export interface DesktopVisibilityEvent {
  showing: boolean;
  blankDesktop?: boolean;
}

export function isBuiltinDesktop(record: InstalledPluginRecord) {
  return (
    record.installSource.type === 'builtin' &&
    record.manifest.id === BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID
  );
}

export type DesktopKind = 'desktop' | 'folder' | 'plugin';
export interface DesktopCardProvider {
  key: string;
  pluginName: string;
  installedAt: string;
  widget: {
    id: string;
    title: string;
    description: string;
    card: { textLabel: string; actions: Array<{ id: string; label: string }> };
  };
}
export function normalizeDesktopColor(input: string): string | undefined {
  const hex = input.trim().replace(/^#/, '');
  if (!/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) return undefined;
  return '#' + (hex.length === 3 ? hex.replace(/./g, '$&$&') : hex).toUpperCase();
}

export interface DesktopLook {
  colorMode: 'followApp' | 'light' | 'dark';
  material: 'followApp' | AppAppearanceConfig['surfaceMode'];
  palette: number;
  customColor?: string;
  opacity: number;
  hoverOpaque: boolean;
  radius: number;
  border: boolean;
  titleBar: boolean;
  titleShade: number;
  titleBottom: boolean;
  titleSize: number;
  tabSize: number;
  blur: number;
  tabsBottom: boolean;
  iconSize: number;
  fontSize: number;
  font: string;
  shadow: boolean;
  picture: string | null;
  cover: boolean;
}
export interface DesktopOptions {
  watch: boolean;
  hidden: boolean;
  hoverExpand: boolean;
  hoverTabs: boolean;
  navigate: boolean;
  animations: boolean;
  doubleClick: boolean;
  desktopMenu: boolean;
  collectUnmatched: boolean;
  groupFolders: boolean;
  nativeMenu: boolean;
  snap: boolean;
  adapt: boolean;
  sort: number;
  daily: boolean;
  keepDays: number;
  toggleKey: string;
  refreshKey: string;
}
export interface DesktopRule {
  title: string;
  pattern: string;
  suffix: string;
  enabled: boolean;
  target: number;
}

/** One-based box-order values. Zero inherits the global sort preference. */
export const desktopFileOrders = ['name', 'modified', 'category', 'extension', 'size'] as const;
export type DesktopFileOrder = (typeof desktopFileOrders)[number];

export interface DesktopCard {
  id: number;
  title: string;
  kind: DesktopKind;
  plugin?: { key: string; installedAt: string; workspace: string; instanceId: string };
  visible: boolean;
  locked: boolean;
  folded: boolean;
  hoverExpand?: boolean;
  listView?: boolean;
  clickThrough?: boolean;
  fileOrder?: DesktopFileOrder;
  folder: string | null;
  note: string;
  surface: boolean;
  look: DesktopLook | null;
  pos: {
    monitor: string;
    x: number;
    y: number;
    width: number;
    height: number;
    workWidth: number;
    workHeight: number;
  };
}
export interface DesktopCardRow {
  extension?: {
    available: boolean;
    reconnect?: string | null;
    view: import('@guyantools/plugin-sdk').PluginDesktopCardView;
    busy: boolean;
  } | null;
  card: DesktopCard;
  typeName: string;
  count: number;
  error: string;
  samples: string[];
  stacked: boolean;
  monitor: string;
  scale: number;
  bounds: { x: number; y: number; width: number; height: number };
}
export interface DesktopItem {
  key: string;
  name: string;
  directory: boolean;
  shared: boolean;
  target: number;
  pin: number | null;
}
export interface DesktopTransfer {
  index: number;
  name: string;
  destination: string;
  included: boolean;
  skipped: boolean;
  directory: boolean;
}

export interface DesktopVersion {
  generation: number;
  revision: number;
}
export interface DesktopSnapshot extends DesktopVersion {
  ready: boolean;
  busy: boolean;
  readOnly: boolean;
  showing: boolean;
  external: boolean;
  selected: number;
  providers: DesktopCardProvider[];
  status: string;
  warning: boolean;
  cards: DesktopCardRow[];
  look: DesktopLook;
  options: DesktopOptions;
  monitors: { id: string; primary: boolean; scale: number; width: number; height: number }[];
  rules: DesktopRule[];
  pins: number;
  desktopCount: number;
  desktopError: string;
  pendingHistory: boolean;
  history: { id: number; daily: boolean; label: string; cards: number; rules: number }[];
  importPrompt: string;
  transfer: { step: 'idle' | 'preview' | 'undo'; total: number; checked: number; report: string };
}

export const desktopPanelKeys = [
  'open',
  'toggle',
  'refresh',
  'desktop',
  'show-desktop',
  'arrange',
  'add-box',
  'add-folder',
  'add-extension',
  'extension-action',
  'reconnect-extension',
  'position',
  'presets',
  'rename',
  'save-card',
  'visible',
  'lock',
  'fold',
  'box-hover-expand',
  'box-view',
  'box-click-through',
  'box-order',
  'save-note',
  'remove',
  'detach-box',
  'dissolve-box',
  'assign-items',
  'remap',
  'clear-pins',
  'save-rule',
  'delete-rule',
  'rule-enabled',
  'rule-up',
  'rule-down',
  'backup',
  'delete-backup',
  'restore',
  'import-layout',
  'export-layout',
  'import-rules',
  'export-rules',
  'apply-import',
  'cancel-import',
  'preview',
  'include',
  'check-all',
  'cancel-transfer',
  'move',
  'undo',
  'finish',
  'shortcuts',
  'watch',
  'hidden',
  'double-click',
  'desktop-menu',
  'animations',
  'hover-expand',
  'hover-tabs',
  'native-menu',
  'navigate',
  'group-folders',
  'collect',
  'snap',
  'adapt',
  'sort',
  'daily',
  'keep',
  'reset-theme',
  'color',
  'custom-color',
  'color-mode',
  'material',
  'opacity',
  'shade',
  'radius',
  'title',
  'title-bottom',
  'tabs-bottom',
  'title-size',
  'tab-size',
  'border',
  'opaque',
  'icons',
  'font',
  'text-size',
  'shadow',
  'picture',
  'clear-picture',
  'cover',
  'blur',
] as const;
export type DesktopKey = (typeof desktopPanelKeys)[number];
export interface DesktopAction {
  key: DesktopKey;
  value?: number;
  text?: string;
  card?: number;
  /** Optional note body saved with a save-card title under the same revision. */
  note?: string;
  confirmed?: boolean;
  rule?: DesktopRule;
  choices?: Record<string, boolean>;
  shortcuts?: [string, string];
}
export type DesktopRequest =
  | { op: 'read'; start?: boolean }
  | (DesktopVersion &
      (
        | { op: 'wait' | 'cancel' }
        | { op: 'apply'; action: DesktopAction }
        | { op: 'items'; offset: number; search: string }
        | { op: 'transfers'; offset: number }
      ));
export type DesktopResponse<Q extends DesktopRequest> = Q extends { op: 'read' | 'apply' }
  ? DesktopSnapshot
  : Q extends { op: 'items' }
    ? DesktopVersion & { rows: DesktopItem[]; total: number }
    : Q extends { op: 'transfers' }
      ? DesktopVersion & { rows: DesktopTransfer[]; total: number }
      : DesktopVersion & { stopped?: boolean };
export type DesktopControl = <Q extends DesktopRequest>(request: Q) => Promise<DesktopResponse<Q>>;

export interface DesktopPin {
  pluginId: string;
  widgetId: string;
  instanceId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export type DesktopPinAction =
  { op: 'list' } | { op: 'add' | 'remove'; pluginId: string; widgetId: string };

export type DesktopWebAppearance = Pick<AppAppearanceConfig, 'theme' | 'surfaceMode'>;

export interface DesktopWebContext extends DesktopWebAppearance {
  pluginId: string;
  instanceId: string;
  widget: import('@guyantools/plugin-sdk').PluginDesktopWidgetContribution;
}
export type DesktopWebApi = import('@guyantools/plugin-sdk').RemoteHostApi & {
  context(): Promise<DesktopWebContext>;
  command(
    trigger: 'load' | 'action'
  ): Promise<import('@guyantools/plugin-sdk').PluginWidgetView | undefined>;
  remove(): Promise<void>;
  onTheme(listener: (appearance: DesktopWebAppearance) => void): () => void;
  onRefresh(listener: () => void): () => void;
};
