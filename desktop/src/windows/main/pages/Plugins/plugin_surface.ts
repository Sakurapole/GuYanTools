import { onBeforeUnmount, onMounted, ref } from 'vue';
import {
  isEmbeddedOnlyPluginPage,
  type InstalledPluginRecord,
  type PluginHostApi,
} from '@/contracts/plugin_host';
import { getErrorMessage, notifyError } from '../../composables/useInAppNotification';

// The page transport is optional on pre-cutover hosts. Missing support must never select HTML.
export type PageHostApi = PluginHostApi & {
  mountRemotePage?(input: {
    pluginId: string;
    pageId: string;
    pageTarget?: string;
    width: number;
    height: number;
    knowledgeEditor?: {
      editorSessionToken: string;
      knowledgePageId: string;
      assetId: string;
      editorId: string;
      formatId: string;
    };
  }): Promise<string>;
};

export type SurfaceIssue = 'upgrade' | 'editor' | 'unavailable' | 'failed' | 'changed' | 'busy';
type EditorTarget = { editorId: string; formatId: string };

export const SURFACE_GUIDANCE: Record<SurfaceIssue, readonly [string, string]> = {
  upgrade: [
    '需升级插件',
    '当前版本不支持共享页面。请在插件平台检查更新，或向作者获取支持 Remote UI 的版本。无需卸载插件。',
  ],
  editor: ['编辑器暂不支持共享运行时', '请在知识库查看文档，或升级到支持宿主文档会话的编辑器。'],
  unavailable: ['插件页面不可用', '请检查插件是否已启用、页面是否可用，以及宿主是否处于安全模式。'],
  busy: ['插件运行资源已满', '请关闭暂时不用的插件页面，或等其他插件的任务结束后重试。'],
  failed: ['页面加载失败', '请检查插件状态后重试。重试不会重新执行之前的操作。'],
  changed: ['插件已更改', '请关闭此页面，再从插件平台或知识库重新打开。'],
};

export function pluginSurfaceErrorText(issue: SurfaceIssue, pluginId: string, error?: unknown) {
  const [, guidance] = SURFACE_GUIDANCE[issue];
  const detail = getErrorMessage(error, '').trim();
  return [`插件：${pluginId}`, guidance, detail ? `错误详情：${detail}` : '']
    .filter(Boolean)
    .join('\n');
}

export function notifyPluginSurfaceError(
  issue: SurfaceIssue,
  pluginId: string,
  error?: unknown,
  clickRoute = '/plugins'
) {
  const [title] = SURFACE_GUIDANCE[issue];
  const message = pluginSurfaceErrorText(issue, pluginId, error);
  return notifyError(new Error(message), title, {
    duration: issue === 'busy' ? 5000 : 0,
    dedupeKey: `plugin-surface:${issue}:${pluginId}:${getErrorMessage(error, '')}`,
    copyText: message,
    clickRoute,
  });
}

export function surfaceError(error: unknown): SurfaceIssue {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : error;
  if (/RUNTIME_BUSY:\s*wait-timeout/.test(String(error))) return 'busy';
  if (/RUNTIME_INCOMPATIBLE|ISOLATION_UNAVAILABLE|LEGACY_.*(DISABLED|BLOCKED)/.test(String(code)))
    return 'upgrade';
  if (/PLUGIN_NOT_ENABLED|PLUGIN_DISABLED|PERMISSION_DENIED/.test(String(code)))
    return 'unavailable';
  return 'failed';
}

type SurfaceMode = 'checking' | 'legacy' | 'remote' | SurfaceIssue;

function resolveMode(
  record: InstalledPluginRecord | undefined,
  pageId: string,
  editor: EditorTarget | undefined,
  sharedOnly: boolean
): SurfaceMode {
  if (record?.status === 'incompatible') return 'upgrade';
  if (!record?.enabled || record.status !== 'enabled') return 'unavailable';
  const { manifest } = record;
  if (!manifest.contributes.pages?.some((page) => page.id === pageId)) return 'unavailable';
  if (
    !editor &&
    (isEmbeddedOnlyPluginPage(record, pageId) ||
      manifest.contributes.knowledgeEditors?.some((item) => item.pageId === pageId))
  )
    return 'editor';

  const runtime: string | undefined = manifest.workerRuntime;
  if (runtime === 'pooled') {
    const contribution = editor
      ? manifest.contributes.knowledgeEditors?.find(
          (item) =>
            item.pageId === pageId &&
            item.id === editor.editorId &&
            item.capabilities.includes('open') &&
            item.formats.some((format) => format.id === editor.formatId)
        )
      : manifest.contributes.knowledgeEditors?.find((item) => item.pageId === pageId);
    const hasEditor = !!contribution;
    if (editor && !contribution) return 'editor';
    if (hasEditor && !editor) return 'editor';
    return typeof (window.pluginHostApi as PageHostApi)?.mountRemotePage === 'function'
      ? 'remote'
      : hasEditor
        ? 'editor'
        : 'upgrade';
  }
  if (sharedOnly || (runtime !== undefined && runtime !== 'browser' && runtime !== 'utility'))
    return 'upgrade';
  if (editor) {
    const contribution = manifest.contributes.knowledgeEditors?.find(
      (item) =>
        item.pageId === pageId &&
        item.id === editor.editorId &&
        item.capabilities.includes('open') &&
        item.formats.some((format) => format.id === editor.formatId)
    );
    if (!contribution) return 'unavailable';
    if (
      contribution.capabilities.includes('save') &&
      (!record.approvedPermissions.includes('files.read') ||
        !record.approvedPermissions.includes('files.write'))
    )
      return 'unavailable';
  }
  return manifest.entry.ui ? 'legacy' : 'upgrade';
}

// Resolve from installed metadata, never from deep-link fields. The host still owns admission.
export function usePluginSurface(pluginId: string, pageId: string, editor?: EditorTarget) {
  const mode = ref<SurfaceMode>('checking');
  const error = ref<unknown>();
  let revision = 0;
  let stop: (() => void) | undefined;
  let binding: string | undefined;

  async function refresh() {
    const request = ++revision;
    error.value = undefined;
    const api = window.pluginHostApi;
    try {
      const [records, summary] = await Promise.all([api.listPlugins(), api.getHostSummary?.()]);
      if (request !== revision) return;
      const record = records.find((item) => item.manifest.id === pluginId);
      const sharedOnly =
        import.meta.env.VITE_PLUGIN_SHARED_RUNTIME_ONLY === 'true' ||
        (summary && 'sharedRuntimeOnly' in summary && summary.sharedRuntimeOnly === true);
      const next =
        summary?.safeMode && record?.installSource?.type !== 'builtin'
          ? 'unavailable'
          : resolveMode(record, pageId, editor, !!sharedOnly);
      // Never rebind an open document or silently downgrade a pooled route on package replacement.
      const key = JSON.stringify([next, record?.manifest.version, record?.packageSha256]);
      if (binding && binding !== key) {
        mode.value = next === 'remote' || next === 'legacy' ? 'changed' : next;
        stop?.();
        stop = undefined;
        return;
      }
      if (next === 'legacy' || next === 'remote') binding = key;
      mode.value = next;
    } catch (caught) {
      // An unrelated registry refresh failure must not destroy a live editing session.
      if (request === revision && !binding) {
        error.value = caught;
        mode.value = 'failed';
      }
    }
  }
  onMounted(() => {
    stop = window.pluginHostApi?.onContributionsChanged?.(refresh);
    void refresh();
  });
  onBeforeUnmount(() => {
    revision++;
    stop?.();
  });
  return { mode, error, refresh };
}
