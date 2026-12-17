import { onBeforeUnmount, onMounted, ref } from 'vue';
import {
  isEmbeddedOnlyPluginPage,
  type InstalledPluginRecord,
  type PluginHostApi,
} from '@/contracts/plugin_host';

// The page transport is optional on pre-cutover hosts. Missing support must never select HTML.
export type PageHostApi = PluginHostApi & {
  mountRemotePage?(input: {
    pluginId: string;
    pageId: string;
    width: number;
    height: number;
  }): Promise<string>;
};

export type SurfaceIssue = 'upgrade' | 'editor' | 'unavailable' | 'failed' | 'changed';
type EditorTarget = { editorId: string; formatId: string };
export function surfaceError(error: unknown): SurfaceIssue {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : error;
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
  if (!editor && isEmbeddedOnlyPluginPage(record, pageId)) return 'editor';

  const runtime: string | undefined = manifest.workerRuntime;
  if (runtime === 'pooled') {
    // A page session has no document handle or versioned save protocol.
    if (editor || manifest.contributes.knowledgeEditors?.some((item) => item.pageId === pageId))
      return 'editor';
    return typeof (window.pluginHostApi as PageHostApi)?.mountRemotePage === 'function'
      ? 'remote'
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
  let revision = 0;
  let stop: (() => void) | undefined;
  let binding: string | undefined;

  async function refresh() {
    const request = ++revision;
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
    } catch {
      // An unrelated registry refresh failure must not destroy a live editing session.
      if (request === revision && !binding) mode.value = 'failed';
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
  return { mode, refresh };
}
