import { acceptHMRUpdate, defineStore } from 'pinia';
import { readonly, ref } from 'vue';
import type {
  ScreenshotCaptureRequest,
  ScreenshotRecognitionResult,
  ScreenshotSessionStateEvent,
} from '@/contracts/screenshot';
import { useInAppNotificationStore } from './in_app_notification_store';

const DEFAULT_CAPTURE_REQUEST: ScreenshotCaptureRequest = { mode: 'region' };

export const useScreenshotStore = defineStore('screenshot', () => {
  const latestResult = ref<ScreenshotRecognitionResult | null>(null);
  const panelOpen = ref(false);
  const capturing = ref(false);
  const sessionState = ref<ScreenshotSessionStateEvent | null>(null);
  const copyingToClipboard = ref(false);
  const savingToFile = ref(false);
  const error = ref('');
  let unsubscribeCaptureResult: (() => void) | undefined;
  let unsubscribeCaptureState: (() => void) | undefined;

  const supported = Boolean(window.screenshotApi);

  function ensureCaptureSubscription() {
    if (unsubscribeCaptureResult || !window.screenshotApi) return;
    unsubscribeCaptureResult = window.screenshotApi.onCaptureResult((result) => {
      latestResult.value = result;
      panelOpen.value = true;
      capturing.value = false;
      error.value = '';
      useInAppNotificationStore().notify({
        tone: 'success',
        title: '截图完成',
        message: '截图已返回主窗口。',
        duration: 2400,
        dedupeKey: 'screenshot:capture-result',
      });
    });
    unsubscribeCaptureState = window.screenshotApi.onCaptureState((event) => {
      sessionState.value = event;
      capturing.value = !['completed', 'cancelled', 'failed'].includes(event.state);
      if (event.state === 'failed') error.value = event.message ?? '截图插件运行失败';
      if (event.state === 'cancelled') error.value = '';
    });
  }

  function disposeCaptureSubscription() {
    unsubscribeCaptureResult?.();
    unsubscribeCaptureResult = undefined;
    unsubscribeCaptureState?.();
    unsubscribeCaptureState = undefined;
  }

  async function startCapture(input: ScreenshotCaptureRequest = DEFAULT_CAPTURE_REQUEST) {
    if (!window.screenshotApi) throw new Error('当前运行环境不支持截图 API');
    capturing.value = true;
    error.value = '';
    try {
      const previous = sessionState.value;
      const result = await window.screenshotApi.startCapture(input);
      // The native window can report a selection or cancellation before the IPC reply.
      if (sessionState.value === previous) {
        capturing.value = result.accepted;
        if (result.accepted && previous?.sessionId !== result.sessionId) {
          sessionState.value = { sessionId: result.sessionId, state: 'selecting' };
        }
      }
      return result;
    } catch (cause) {
      capturing.value = false;
      error.value = cause instanceof Error ? cause.message : String(cause);
      useInAppNotificationStore().notify({
        tone: 'error',
        title: '截图启动失败',
        message: error.value,
        duration: 3600,
        dedupeKey: 'screenshot:start-error',
      });
      throw cause;
    }
  }

  async function cancelCapture() {
    if (!window.screenshotApi) return;
    await window.screenshotApi.cancelCapture();
    capturing.value = false;
  }

  async function copyToClipboard() {
    const base64 = latestResult.value?.image.pngBase64;
    if (!base64 || !window.screenshotApi) return;
    copyingToClipboard.value = true;
    try {
      await window.screenshotApi.saveToClipboard(base64);
      useInAppNotificationStore().notify({
        tone: 'success',
        title: '已复制到剪贴板',
        message: '截图图像已复制。',
        duration: 2000,
        dedupeKey: 'screenshot:clipboard-copy',
      });
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      copyingToClipboard.value = false;
    }
  }

  async function saveToFile() {
    const base64 = latestResult.value?.image.pngBase64;
    if (!base64 || !window.screenshotApi) return;
    savingToFile.value = true;
    try {
      await window.screenshotApi.saveToFile(base64);
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      savingToFile.value = false;
    }
  }

  function closePanel() {
    panelOpen.value = false;
  }

  return {
    latestResult: readonly(latestResult),
    panelOpen,
    capturing: readonly(capturing),
    sessionState: readonly(sessionState),
    copyingToClipboard: readonly(copyingToClipboard),
    savingToFile: readonly(savingToFile),
    error: readonly(error),
    supported,
    ensureCaptureSubscription,
    disposeCaptureSubscription,
    startCapture,
    cancelCapture,
    copyToClipboard,
    saveToFile,
    closePanel,
  };
});

if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useScreenshotStore, import.meta.hot));
