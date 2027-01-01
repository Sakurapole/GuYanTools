import { computed, onMounted, onUnmounted, ref } from 'vue';
import type {
  AndroidDevice,
  AndroidMirrorStats,
  AndroidSession,
  AndroidToolchainDownloadProgress,
  AndroidToolchainStatus,
} from '@/contracts/android-tools';
import { androidErrorMessage } from './android_errors';

export function useAndroidTools() {
  const toolchain = ref<AndroidToolchainStatus | null>(null);
  const devices = ref<AndroidDevice[]>([]);
  const sessions = ref<AndroidSession[]>([]);
  const stats = ref<Record<string, AndroidMirrorStats>>({});
  const sharingSerial = ref('');
  const selectedSerial = ref('');
  const loading = ref(true);
  const refreshing = ref(false);
  const busy = ref('');
  const error = ref('');
  const download = ref<AndroidToolchainDownloadProgress>({ phase: 'idle', percent: 0 });
  const installing = ref(false);
  const downloading = computed(
    () =>
      installing.value || ['downloading', 'extracting', 'verifying'].includes(download.value.phase)
  );
  const selected = computed(() =>
    devices.value.find((device) => device.serial === selectedSerial.value)
  );
  const ready = computed(() =>
    Boolean(toolchain.value?.available && selected.value?.state === 'device')
  );
  const activeSession = computed(() =>
    sessions.value.find((item) => item.deviceSerial === selectedSerial.value)
  );
  const canStart = computed(
    () => ready.value && !activeSession.value && !busy.value && !downloading.value
  );
  const cleanups: Array<() => void> = [];
  let deviceRevision = 0;
  let sessionRevision = 0;
  let progressRevision = 0;
  let disposed = false;

  function applyDevices(next: AndroidDevice[], preferred?: string) {
    deviceRevision++;
    devices.value = next;
    if (preferred && next.some((item) => item.serial === preferred))
      selectedSerial.value = preferred;
    if (next.some((item) => item.serial === selectedSerial.value)) return;
    selectedSerial.value =
      next.find((device) => device.state === 'device')?.serial ?? next[0]?.serial ?? '';
  }

  function updateSession(session: AndroidSession) {
    sessionRevision++;
    const id = session.sessionId;
    if (session.status === 'failed' || session.status === 'exited') {
      sessions.value = sessions.value.filter((item) => item.sessionId !== id);
      delete stats.value[id];
      if (session.status === 'failed') {
        error.value = session.errorMessage || androidErrorMessage(session.errorCode);
      }
      return;
    }
    const index = sessions.value.findIndex((item) => item.sessionId === id);
    if (index === -1) sessions.value.push(session);
    else sessions.value[index] = session;
  }

  async function refresh() {
    if (refreshing.value || disposed) return;
    const api = window.androidApi;
    if (!api) {
      error.value = 'Android 工具接口不可用，请重启应用后重试。';
      loading.value = false;
      return;
    }
    refreshing.value = true;
    error.value = '';
    try {
      const status = await api.getToolchainStatus();
      if (disposed) return;
      toolchain.value = status;
      if (!status.available) {
        applyDevices([]);
        return;
      }
      const deviceAtStart = deviceRevision;
      const sessionAtStart = sessionRevision;
      const [nextDevices, nextSessions] = await Promise.all([
        api.listDevices(),
        api.listSessions(),
      ]);
      if (disposed) return;
      if (deviceAtStart === deviceRevision) applyDevices(nextDevices);
      if (sessionAtStart === sessionRevision) {
        sessions.value = nextSessions.filter((item) => !['failed', 'exited'].includes(item.status));
        const last = nextSessions.at(-1);
        if (loading.value && last?.status === 'failed')
          error.value = last.errorMessage || androidErrorMessage(last.errorCode);
      }
    } catch (cause) {
      error.value = androidErrorMessage(cause);
    } finally {
      refreshing.value = false;
      loading.value = false;
    }
  }

  function applyProgress(progress: AndroidToolchainDownloadProgress) {
    progressRevision++;
    download.value = progress;
    if (progress.phase === 'failed') error.value = androidErrorMessage(progress.errorMessage);
    if (progress.phase === 'completed' && !installing.value) void refresh();
  }

  async function installTools() {
    if (downloading.value || !window.androidApi) return;
    installing.value = true;
    error.value = '';
    try {
      toolchain.value = await window.androidApi.downloadToolchain();
      download.value = { phase: 'completed', percent: 100 };
      await refresh();
    } catch (cause) {
      error.value = androidErrorMessage(cause);
      download.value = { phase: 'failed', percent: 0 };
    } finally {
      installing.value = false;
    }
  }

  async function run(label: string, action: () => Promise<void>) {
    if (busy.value) return;
    busy.value = label;
    error.value = '';
    try {
      await action();
    } catch (cause) {
      error.value = androidErrorMessage(cause);
    } finally {
      busy.value = '';
    }
  }

  async function startSession(mode: AndroidSession['mode'], start: () => Promise<AndroidSession>) {
    if (!canStart.value) return;
    await run(mode, async () => {
      const revision = sessionRevision;
      const session = await start();
      // The native process may have reported startup or exit before invoke resolved.
      if (revision === sessionRevision) updateSession(session);
    });
  }

  async function stopSession(sessionId: string) {
    await run(sessionId, async () => {
      await window.androidApi.stopSession(sessionId);
      sessions.value = sessions.value.filter((item) => item.sessionId !== sessionId);
      delete stats.value[sessionId];
    });
  }

  async function disconnect(serial: string) {
    await run('disconnect', async () => {
      const next = await window.androidApi.disconnectWireless(serial);
      applyDevices(next);
    });
  }

  async function stopSharing() {
    try {
      await window.androidApi.input?.stop('user');
      sharingSerial.value = '';
    } catch (cause) {
      error.value = androidErrorMessage(cause);
    }
  }

  onMounted(() => {
    const api = window.androidApi;
    if (api) {
      if (api.input) {
        let updated = false;
        cleanups.push(
          api.input.onStatus((status) => {
            updated = true;
            sharingSerial.value = status.running ? status.deviceSerial : '';
          })
        );
        void api.input
          .getStatus()
          .then((status) => {
            if (!updated && !disposed && status.running) sharingSerial.value = status.deviceSerial;
          })
          .catch((): undefined => undefined);
      }
      cleanups.push(
        api.onSessionEvent(({ session }) => updateSession(session)),
        api.onDevicesChanged(({ devices: next }) => {
          if (toolchain.value?.available) applyDevices(next);
        }),
        api.onMirrorStats((sample) => {
          if (sessions.value.some((session) => session.sessionId === sample.sessionId)) {
            stats.value[sample.sessionId] = sample;
          }
        }),
        api.onToolchainDownloadProgress(applyProgress)
      );
      void api
        .getToolchainDownloadStatus()
        .then((progress) => {
          if (!disposed && progressRevision === 0) applyProgress(progress);
        })
        .catch((): undefined => undefined);
    }
    void refresh();
  });

  onUnmounted(() => {
    disposed = true;
    for (const unsubscribe of cleanups) unsubscribe();
  });

  return {
    toolchain,
    devices,
    selectedSerial,
    selected,
    ready,
    canStart,
    sessions,
    activeSession,
    stats,
    loading,
    refreshing,
    busy,
    error,
    download,
    downloading,
    refresh,
    installTools,
    applyDevices,
    startSession,
    stopSession,
    disconnect,
    sharingSerial,
    stopSharing,
  };
}
