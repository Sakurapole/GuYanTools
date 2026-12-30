import type { App } from 'vue';
import {
  useInAppNotificationStore,
  type InAppNotificationInput,
  type InAppNotificationTone,
} from '../stores/in_app_notification_store';

export function getErrorMessage(error: unknown, fallback = '未知错误') {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String((error as { message?: unknown }).message ?? '').trim();
    if (message) return message;
  }
  return fallback;
}

export function notifyInApp(
  tone: InAppNotificationTone,
  title: string,
  message: string,
  options?: Omit<InAppNotificationInput, 'tone' | 'title' | 'message'>
) {
  return useInAppNotificationStore().notify({
    ...options,
    tone,
    title,
    message,
  });
}

export function notifyInAppPayload(input: InAppNotificationInput) {
  return useInAppNotificationStore().notify(input);
}

export function notifyError(
  error: unknown,
  title = '操作失败',
  options?: { duration?: number; dedupeKey?: string; copyText?: string; clickRoute?: string }
) {
  const message = getErrorMessage(error);
  return notifyInApp('error', title, message, {
    ...options,
    copyText: options?.copyText ?? message,
  });
}

export function notifyWarning(
  message: string,
  title = '请注意',
  options?: { duration?: number; dedupeKey?: string }
) {
  return notifyInApp('warning', title, message, options);
}

export function notifyInfo(
  message: string,
  title = '提示',
  options?: { duration?: number; dedupeKey?: string }
) {
  return notifyInApp('info', title, message, options);
}

export function notifySuccess(
  message: string,
  title = '已完成',
  options?: { duration?: number; dedupeKey?: string }
) {
  return notifyInApp('success', title, message, options);
}

export function isBenignResizeObserverLoopError(error: unknown) {
  const message = getErrorMessage(error, '');
  return (
    message === 'ResizeObserver loop completed with undelivered notifications.' ||
    message === 'ResizeObserver loop limit exceeded'
  );
}

export function installInAppErrorHandlers(app: App) {
  // 防止错误处理器自身触发通知渲染导致循环
  let isHandlingError = false;

  // Vue DevTools 在开发模式下注入 __vrv_devtools 属性，组件实例为 null 时会抛错
  // 这是 DevTools 的已知问题，不需要通知用户
  function isDevtoolsInternalError(error: unknown): boolean {
    return getErrorMessage(error, '').includes('__vrv_devtools');
  }

  app.config.errorHandler = (error, _instance, info) => {
    if (isDevtoolsInternalError(error)) return;
    if (isHandlingError) {
      console.error('[Vue] Unhandled component error (suppressed):', info, error);
      return;
    }
    isHandlingError = true;
    try {
      console.error('[Vue] Unhandled component error:', info, error);
      notifyError(error, '页面组件异常', {
        dedupeKey: `vue:${info}:${getErrorMessage(error)}`,
      });
    } finally {
      isHandlingError = false;
    }
  };

  window.addEventListener('error', (event) => {
    const error = event.error ?? event.message;
    if (isBenignResizeObserverLoopError(error)) {
      event.preventDefault();
      return;
    }
    if (isDevtoolsInternalError(error)) {
      event.preventDefault();
      return;
    }
    if (isHandlingError) return;
    isHandlingError = true;
    try {
      console.error('[Window] Unhandled error:', error);
      notifyError(error, '页面运行异常', {
        dedupeKey: `window:${event.filename}:${event.lineno}:${event.colno}:${getErrorMessage(error)}`,
      });
    } finally {
      isHandlingError = false;
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    window.setTimeout(() => {
      if (event.defaultPrevented) return;
      if (isDevtoolsInternalError(event.reason)) return;
      if (isHandlingError) return;
      isHandlingError = true;
      try {
        console.error('[Window] Unhandled promise rejection:', event.reason);
        notifyError(event.reason, '异步操作失败', {
          dedupeKey: `promise:${getErrorMessage(event.reason)}`,
        });
      } finally {
        isHandlingError = false;
      }
    }, 0);
  });
}
