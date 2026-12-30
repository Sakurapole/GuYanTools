import { onMounted, onUnmounted, ref, shallowRef } from 'vue';
import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';
import { errorText, type QueueState, type TaskProgress } from './download';

export function useDownloads(api: PluginRuntimeApi) {
  const queue = shallowRef<QueueState>();
  const busy = ref(false);
  const loading = ref(false);
  const feedback = ref<{ text: string; error: boolean }>();
  const pendingProgress = new Map<string, { progress: TaskProgress; sequence: number }>();
  let off: (() => void) | undefined;
  let disposed = false;
  let generation = 0;
  let refreshNeeded = false;
  let refreshJob: Promise<void> | undefined;

  async function notifyHost(text: string, error: boolean) {
    try {
      await api.system.showInAppNotification({
        type: 'richText',
        size: 'sm',
        title: '并发下载器',
        message: text,
        tone: error ? 'error' : 'success',
        clickRoute: '/plugins/runtime/guyantools.download-manager/main',
      });
    } catch {
      // The inline error remains available when the host notification is unavailable.
    }
  }

  async function notifySystem(text: string) {
    try {
      await api.system.showNotification({
        type: 'richText',
        size: 'md',
        title: '并发下载器',
        message: text,
        tone: 'success',
        clickRoute: '/plugins/runtime/guyantools.download-manager/main',
      });
    } catch {
      // The native system notification may be unavailable or not approved.
    }
  }

  function notice(text: string, error = false) {
    feedback.value = error ? { text, error: true } : undefined;
    void notifyHost(text, error);
  }

  function updateProgress(progress: TaskProgress, sequence: number) {
    const current = queue.value;
    if (!current || sequence <= current.sequence) return;
    const index = current.tasks.findIndex((task) => task.id === progress.id);
    if (index < 0) return;
    const tasks = current.tasks.slice();
    tasks[index] = { ...tasks[index], ...progress };
    queue.value = { ...current, tasks, sequence };
  }

  async function load() {
    loading.value = true;
    try {
      while (refreshNeeded && !disposed) {
        refreshNeeded = false;
        const requestGeneration = generation;
        try {
          const next = await api.nativeCore.invoke<QueueState>('download.queue.get', {
            with_settings: true,
          });
          if (disposed || generation !== requestGeneration) continue;
          queue.value = next;
          const buffered = [...pendingProgress.values()].sort((a, b) => a.sequence - b.sequence);
          pendingProgress.clear();
          for (const { progress, sequence } of buffered) updateProgress(progress, sequence);
        } catch (error) {
          if (!disposed && generation === requestGeneration) notice(errorText(error), true);
        }
      }
    } finally {
      loading.value = false;
      refreshJob = undefined;
      if (refreshNeeded && !disposed) void refresh();
    }
  }

  function refresh() {
    if (disposed) return;
    refreshNeeded = true;
    return (refreshJob ??= load());
  }

  onMounted(() => {
    off = api.nativeCore.onEvent(({ channel, payload, sequence }) => {
      if (channel === 'download.progress' && sequence !== undefined) {
        const progress = payload as TaskProgress;
        if (refreshJob) pendingProgress.set(progress.id, { progress, sequence });
        updateProgress(progress, sequence);
      } else if (channel === 'download.queue.changed') {
        void refresh();
      } else if (channel === 'download.core.failed') {
        generation++;
        refreshNeeded = false;
        pendingProgress.clear();
        queue.value = undefined;
        notice('下载核心已退出，重新连接后可查看队列并继续任务。', true);
      } else if (channel === 'download.queue.error') {
        notice((payload as { message?: string })?.message ?? '保存下载状态失败', true);
      }
    });
    void refresh();
  });

  onUnmounted(() => {
    disposed = true;
    pendingProgress.clear();
    off?.();
  });

  async function run<T>(method: string, payload: unknown): Promise<T | undefined> {
    if (busy.value) return;
    busy.value = true;
    feedback.value = undefined;
    try {
      const result = await api.nativeCore.invoke<T>('download.' + method, payload);
      await refresh();
      return result;
    } catch (error) {
      notice(errorText(error), true);
    } finally {
      busy.value = false;
    }
  }

  return { queue, loading, busy, feedback, notice, notifySystem, refresh, run };
}
