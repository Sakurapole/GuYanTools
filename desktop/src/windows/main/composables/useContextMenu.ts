import type { KnowledgeNode, KnowledgeAsset, KnowledgePageDetail } from '@/contracts/knowledge';
import type { PluginCommandContext } from '@guyantools/plugin-sdk';
import type { FileTransferEntry } from '@/contracts/ftp';
import { dispatchMenu, matchesMenu, menuWorkspaceKey } from './usePluginAppMenu';
import { type Component, reactive, ref, shallowRef } from 'vue';
import { notifyError } from './useInAppNotification';

/**
 * 右键菜单项定义
 */
export interface ContextMenuItem {
  /** 唯一标识 */
  id: string;
  /** 显示文本 */
  label: string;
  /** 图标组件（Vue component） */
  icon?: Component;
  /** 图标 props（传递给图标组件的属性） */
  iconProps?: Record<string, unknown>;
  /** 是否为危险操作（红色高亮） */
  danger?: boolean;
  /** 是否禁用 */
  disabled?: boolean;
  /** 此项之前是否插入分割线 */
  divided?: boolean;
  /** 子菜单项 */
  children?: ContextMenuItem[];
  /** 点击后执行的动作 */
  action?: () => void;
}

type MenuMetadata = Pick<PluginCommandContext, 'resource' | 'selection' | 'widget'>;
export interface MenuSelection {
  metadata: MenuMetadata;
  isCurrent: () => boolean;
  text?: string;
  fingerprint?: () => Promise<string>;
}

export function fileMetadata(
  name: string,
  directory = false
): Pick<NonNullable<PluginCommandContext['resource']>, 'kind' | 'extension'> {
  if (directory) return { kind: 'directory' };
  const extension = /\.([a-z0-9]{1,16})$/i.exec(name)?.[1].toLowerCase();
  if (!extension) return { kind: 'file' };
  const kind = /^(png|jpe?g|gif|bmp|webp|ico|avif|heic|tiff?|svg)$/.test(extension)
    ? 'image'
    : /^(mp4|m4v|mov|mkv|avi|webm|flv|mpeg|mpg|wmv|m2ts)$/.test(extension)
      ? 'video'
      : /^(md|markdown|mdx)$/.test(extension)
        ? 'markdown'
        : 'file';
  return { kind, extension };
}

export function fileMenuSelection(
  origin: 'local' | 'ftp',
  read: () => FileTransferEntry[]
): MenuSelection {
  const entries = read();
  const identity = (rows: FileTransferEntry[]) =>
    JSON.stringify(rows.map((row) => [row.path, row.name, row.isDir, row.size, row.modifiedAt]));
  const initial = identity(entries);
  const target: MenuSelection = {
    metadata: { selection: { count: entries.length } },
    isCurrent: () => entries.length > 0 && identity(read()) === initial,
  };
  if (entries.length === 1) {
    const { path, name, size, modifiedAt, isDir } = entries[0];
    target.metadata.resource = { origin, ...fileMetadata(name, isDir) };
    if (origin === 'local' && !isDir && Number.isSafeInteger(modifiedAt)) {
      target.fingerprint = async () => {
        const data = new TextEncoder().encode(JSON.stringify([path, size, modifiedAt]));
        const hash = await crypto.subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join(
          ''
        );
      };
    }
  }
  return target;
}

export function knowledgeMenuSelection(
  node: KnowledgeNode,
  store: {
    nodes: KnowledgeNode[];
    selectedPage: KnowledgePageDetail | null;
    selectedAsset: KnowledgeAsset | null;
  },
  element: HTMLElement
): MenuSelection {
  const { id, updatedAt } = node;
  const page = store.selectedPage?.node.id === id ? store.selectedPage.page : undefined;
  const asset =
    page?.sourceAssetId && page.sourceAssetId === store.selectedAsset?.id
      ? store.selectedAsset
      : undefined;
  const resource: MenuMetadata['resource'] = { origin: 'knowledge', id, kind: 'document' };
  if (node.nodeType === 'folder') resource.kind = 'directory';
  else if (page?.pageType === 'markdown')
    Object.assign(resource, { kind: 'markdown', extension: 'md' });
  else if (asset) Object.assign(resource, fileMetadata(asset.originalName));
  return {
    metadata: { resource, selection: { count: 1 } },
    isCurrent: () =>
      element.isConnected &&
      (!page || store.selectedPage?.page === page) &&
      store.nodes.some(
        (live) =>
          live.id === id && live.updatedAt === updatedAt && !live.deletedAt && !live.isArchived
      ),
  };
}

/** Capture only a selection in the surface the user actually clicked. */
export function textMenuSelection(
  event: MouseEvent,
  base?: MenuSelection
): MenuSelection | undefined {
  const root = event.currentTarget as HTMLElement;
  const target = event.composedPath()[0];
  let read: () => string | undefined;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    if (target instanceof HTMLInputElement && !['text', 'search'].includes(target.type))
      return base;
    const { selectionStart: start, selectionEnd: end } = target;
    if (start == null || end == null || start === end) return base;
    read = () =>
      target.isConnected && target.selectionStart === start && target.selectionEnd === end
        ? target.value.slice(start, end)
        : undefined;
  } else {
    const current = window.getSelection();
    if (
      !current?.rangeCount ||
      current.isCollapsed ||
      !root.contains(current.anchorNode) ||
      !root.contains(current.focusNode)
    )
      return base;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = current;
    read = () => {
      const live = window.getSelection();
      if (
        root.isConnected &&
        live &&
        live.anchorNode === anchorNode &&
        live.anchorOffset === anchorOffset &&
        live.focusNode === focusNode &&
        live.focusOffset === focusOffset
      )
        return live.toString();
    };
  }
  const text = read();
  if (!text?.trim() || text.length > 16384) return base;
  return {
    metadata: { ...base?.metadata, selection: { count: 1, hasText: true } },
    text,
    isCurrent: () => (!base || base.isCurrent()) && read() === text,
  };
}

const visible = ref(false);
const position = reactive({ x: 0, y: 0 });
const items = shallowRef<ContextMenuItem[]>([]);
let menuRevision = 0;
let lastOpened = 0;
let unsubscribe: (() => void) | undefined;

// Keep a click inside the menu from collapsing the editor selection before dispatch.
function preserveSelection(event: MouseEvent) {
  if (
    event
      .composedPath()
      .some((node) => node instanceof Element && node.classList.contains('context-menu-branch'))
  )
    event.preventDefault();
}

function open(x: number, y: number, menuItems: ContextMenuItem[], target?: MenuSelection) {
  close();
  const revision = menuRevision;
  lastOpened = revision;
  items.value = menuItems;
  position.x = x;
  position.y = y;
  visible.value = true;
  const api = typeof window === 'undefined' ? undefined : window.pluginHostApi;
  if (!api) return;
  const current = () =>
    visible.value && revision === menuRevision && (!target || target.isCurrent());
  if (target?.text && typeof document !== 'undefined')
    document.addEventListener('mousedown', preserveSelection, true);
  unsubscribe = api.onContributionsChanged?.(close);
  void Promise.all([api.listContributions(), menuWorkspaceKey()])
    .then(([summary, workspaceKey]) => {
      if (!current()) return;
      const context: PluginCommandContext = {
        ...target?.metadata,
        source: 'context',
        workspaceKey,
      };
      const pluginItems = summary.menus
        .filter(
          (item) =>
            matchesMenu(api, item, context) &&
            (item.contribution.input !== 'file' || target?.fingerprint)
        )
        .map((item): ContextMenuItem => ({
          id: 'plugin-context:' + item.pluginId + ':' + item.contribution.id,
          label: item.contribution.title,
          action: async () => {
            if (!current()) return;
            try {
              const payload = { ...context };
              if (item.contribution.input === 'text') {
                if (!target?.text) return;
                payload.selection = { count: 1, hasText: true, text: target.text };
              }
              if (item.contribution.input === 'file') {
                if (!target?.fingerprint || !context.resource) return;
                const fingerprint = await target.fingerprint();
                if (!target.isCurrent() || revision !== lastOpened) return;
                payload.resource = { ...context.resource, fingerprint };
              }
              await dispatchMenu(api, item, payload);
            } catch (error) {
              notifyError(error, '插件命令执行失败：' + item.contribution.title);
            }
          },
        }));
      if (pluginItems.length) {
        items.value = [
          ...menuItems,
          {
            id: 'plugin-context-contributions',
            label: '插件',
            divided: menuItems.length > 0,
            children: pluginItems,
          },
        ];
      }
    })
    .catch((error) => {
      console.warn('[ContextMenu] Failed to load plugin contributions:', error);
    });
}

/**
 * 关闭右键菜单
 */
function close() {
  ++menuRevision;
  unsubscribe?.();
  unsubscribe = undefined;
  if (typeof document !== 'undefined')
    document.removeEventListener('mousedown', preserveSelection, true);

  visible.value = false;
  items.value = [];
}

/**
 * 全局右键菜单管理 composable（单例）
 *
 * 核心特性：
 * - 全局唯一菜单实例，任何地方调用 `open()` 会自动关闭上一个菜单
 * - 数据驱动：通过传入 `ContextMenuItem[]` 定义菜单内容
 * - 渲染由 `GlobalContextMenu.vue` 组件负责
 */
export function useContextMenu() {
  return { visible, position, items, open, close };
}
