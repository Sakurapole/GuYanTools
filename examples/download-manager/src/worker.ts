import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';
import { h } from 'vue';

export async function activate(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  const pendingStartOnAdd = new Map<string, boolean>();
  const notify = async (title: string, message: string) => {
    if (signal.aborted || !context.permissions.includes('system.notifications')) return;
    try {
      await api.system.showNotification({
        type: 'richText',
        size: 'md',
        title,
        message,
        tone: 'success',
        clickRoute: '/plugins/runtime/guyantools.download-manager/main',
      });
    } catch {
      // Notification permission or host notification service may be unavailable.
    }
  };
  await api.commands.register('guyantools.download-manager.open', () =>
    api.navigation.openRoute('/plugins/runtime/guyantools.download-manager/main')
  );
  await api.commands.register('guyantools.download-manager.browser', async (payload) => {
    const input = payload as {
      linkUrl?: string;
      downloadUrl?: string;
      finalUrl?: string;
      filename?: string;
      mime?: string;
      totalBytes?: number;
    };
    const url = input.downloadUrl ?? input.finalUrl ?? input.linkUrl;
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('DOWNLOAD_BROWSER_URL_UNSUPPORTED');
    const queue = await api.nativeCore.invoke<{
      settings?: { start_on_add?: boolean };
    }>('download.queue.get', { with_settings: true });
    const startOnAdd = queue.settings?.start_on_add === true;
    const takeover = typeof input.downloadUrl === 'string' || typeof input.finalUrl === 'string';
    const prepared = await api.nativeCore.invoke('download.task.add', {
      url,
      custom_name: input.filename,
      paused: takeover ? true : !startOnAdd,
    });
    await notify('任务已添加', `已添加「${input.filename || url}」到下载队列。`);
    const taskId = extractTaskId(prepared);
    if (takeover && taskId) pendingStartOnAdd.set(taskId, startOnAdd);
    return { status: 'prepared', result: prepared };
  });
  api.browser.onHandoff((record) => {
    if (record.pluginId !== 'guyantools.download-manager') return;
    void (async () => {
      const taskId =
        record.result && typeof record.result === 'object'
          ? 'id' in record.result
            ? String(record.result.id)
            : 'taskId' in record.result
              ? String(record.result.taskId)
              : undefined
          : undefined;
      if (!taskId) return;
      const startOnAdd = pendingStartOnAdd.get(taskId) ?? true;
      pendingStartOnAdd.delete(taskId);
      if (record.status === 'confirmed' && startOnAdd)
        await api.nativeCore.invoke('download.task.start', { task_ids: [taskId] });
      if (record.status === 'rejected' || record.status === 'recovery-required')
        await api.nativeCore.invoke('download.task.pause', { task_ids: [taskId] });
    })();
  });
  const disposeCoreEvents = api.nativeCore.onEvent(({ channel, payload }) => {
    if (channel !== 'download.task.completed') return;
    const task = payload as { name?: unknown };
    const name = typeof task?.name === 'string' && task.name ? task.name : '文件';
    void notify('下载完成', `「${name}」已下载完成。`);
  });
  const dispose = registerRemoteWidgets(api, {
    'page:main': async () => {
      const [{ default: Page }, { default: css }] = await Promise.all([
        import('./ui/Page.vue'),
        import('./ui/page.css?inline'),
      ]);
      return { default: () => h(Page, { api }), css };
    },
  });
  signal.addEventListener(
    'abort',
    () => {
      dispose();
      disposeCoreEvents();
    },
    { once: true }
  );
  await api.lifecycle.ready();
}

function extractTaskId(value: unknown): string | undefined {
  let current = value;
  for (let depth = 0; depth < 4; depth++) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    const object = current as { id?: unknown; taskId?: unknown; result?: unknown };
    const direct = object.id ?? object.taskId;
    if (typeof direct === 'string' && direct.length > 0) return direct;
    current = object.result;
  }
  return undefined;
}
