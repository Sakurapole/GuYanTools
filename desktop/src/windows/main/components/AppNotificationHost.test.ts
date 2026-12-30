// @vitest-environment jsdom
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import AppNotificationHost from './AppNotificationHost.vue';
import { useInAppNotificationStore } from '../stores/in_app_notification_store';

const UiIconButtonStub = {
  props: ['title', 'ariaLabel'],
  template: '<button :title="title" :aria-label="ariaLabel"><slot /></button>',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it('copies notification error details through the application clipboard API', async () => {
  const writeClipboardText = vi.fn(async () => {});
  vi.stubGlobal('shellApi', { writeClipboardText });
  const pinia = createPinia();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/plugins', component: { template: '<div />' } }],
  });
  await router.push('/plugins');
  const store = useInAppNotificationStore(pinia);
  store.notify({
    tone: 'error',
    title: '页面加载失败',
    message: '插件：guyantools.feed-aggregator',
    copyText: '插件：guyantools.feed-aggregator\n错误详情：RUNTIME_BUSY',
    duration: 0,
  });

  const wrapper = mount(AppNotificationHost, {
    global: {
      plugins: [pinia, router],
      stubs: { UiIconButton: UiIconButtonStub },
    },
  });
  await nextTick();

  const copyButton = document.body.querySelector<HTMLButtonElement>(
    'button[aria-label="复制错误信息"]'
  );
  expect(copyButton).toBeTruthy();
  copyButton!.click();
  expect(writeClipboardText).toHaveBeenCalledWith(
    '插件：guyantools.feed-aggregator\n错误详情：RUNTIME_BUSY'
  );
  wrapper.unmount();
});
