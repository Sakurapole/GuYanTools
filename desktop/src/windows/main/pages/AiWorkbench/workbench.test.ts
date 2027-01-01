import { describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import type { AiEvent, AiSnapshot, AiWorkbenchApi } from '@/contracts/ai_workbench';
import {
  defaultPreferences,
  defaultProviders,
  estimateImageOutput,
} from '@/shared/ai-workbench/models';
import { makeTopic, provideWorkbench } from './workbench';
import MarkdownAnswer from './MarkdownAnswer.vue';

function snapshot(): AiSnapshot {
  const providers = defaultProviders();
  providers[0].credential = 'saved';
  const topic = makeTopic();
  topic.model = { providerId: 'openai', modelId: 'gpt-5-mini' };
  return {
    revision: 0,
    providers,
    topics: [topic],
    messages: [],
    assets: [],
    creations: [],
    preferences: defaultPreferences(),
  };
}
async function mount() {
  const data = snapshot(),
    listeners = new Set<(evt: AiEvent) => void>();
  const api: Partial<AiWorkbenchApi> = {
    open: vi.fn(async () => structuredClone(data)),
    savePreferences: vi.fn(async (): Promise<void> => {}),
    saveTopic: vi.fn(async (): Promise<void> => {}),
    send: vi.fn(async () => 'turn'),
    generate: vi.fn(async () => 'art'),
    onEvent: vi.fn((callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    }),
  };
  const original = window.aiWorkbenchApi;
  window.aiWorkbenchApi = api as AiWorkbenchApi;
  let w!: ReturnType<typeof provideWorkbench>;
  const visible = ref(true);
  const text = ref('');
  const screen = defineComponent({
    setup() {
      w = provideWorkbench();
      return () => h(MarkdownAnswer, { text: text.value });
    },
  });
  const shell = createApp({
    render: () => h(KeepAlive, {}, () => (visible.value ? h(screen) : null)),
  });
  const container = document.createElement('section');
  document.body.appendChild(container);
  shell.mount(container);
  await vi.waitFor(() => expect(w.ready).toBe(true));
  return {
    api,
    w,
    visible,
    text,
    listeners,
    container,
    finish() {
      shell.unmount();
      window.aiWorkbenchApi = original;
      container.remove();
    },
  };
}
describe('内置 AI 工作台', () => {
  it('releases and rebinds one subscription and flushes a topic draft on deactivation', async () => {
    const { w, visible, listeners, api, finish } = await mount();
    try {
      expect(listeners.size).toBe(1);
      w.current.draft = '保留草稿';
      w.remember(w.current);
      visible.value = false;
      await nextTick();
      expect(api.saveTopic).toHaveBeenCalledWith(expect.objectContaining({ draft: '保留草稿' }));
      expect(listeners.size).toBe(0);
      visible.value = true;
      await nextTick();
      await nextTick();
      expect(listeners.size).toBe(1);
      expect(api.open).toHaveBeenCalledTimes(2);
    } finally {
      finish();
    }
    expect(listeners.size).toBe(0);
  });
  it('keeps transfer local until generation is confirmed and preserves the draft on cancel', async () => {
    const { w, api, finish } = await mount();
    try {
      w.openImage('山和湖');
      expect(w.view).toBe('studio');
      expect(api.generate).not.toHaveBeenCalled();
      const cancel = w.generate();
      expect(w.notice?.body).toContain('api.openai.com');
      w.decide(false);
      await cancel;
      expect(w.studio.prompt).toBe('山和湖');
      expect(api.generate).not.toHaveBeenCalled();
      const submit = w.generate();
      w.decide(true);
      await submit;
      expect(api.generate).toHaveBeenCalledTimes(1);
      w.openImage('湖泊');
      expect(api.send).not.toHaveBeenCalled();
    } finally {
      finish();
    }
  });
  it('renders code and Markdown without model-initiated downloads or embedded HTML', async () => {
    const { text, container, finish } = await mount();
    try {
      text.value =
        '**重点**\n\n<img src="https://invalid.example/x" onerror="alert(1)">\n\n![x](https://invalid.example/data)\n\n[link](javascript:alert(1))\n\n~~~ts\nconst x = 1\n~~~';
      await nextTick();
      expect(container.querySelector('strong')?.textContent).toBe('重点');
      expect(container.querySelector('pre code')?.textContent).toContain('const x = 1');
      expect(
        container.querySelector(
          'img,script,iframe,a,.rich > div:not(.code-block) svg,[onclick],[onerror],[onload]'
        )
      ).toBeNull();
    } finally {
      finish();
    }
  });
  it('does not assign direct pricing to a custom gateway', () => {
    const provider = defaultProviders()[1],
      model = provider.models[1];
    expect(estimateImageOutput(provider, model, defaultPreferences().studio)).toBe('0.050');
    expect(
      estimateImageOutput(
        { ...provider, baseUrl: 'https://other.example' },
        model,
        defaultPreferences().studio
      )
    ).toBe('');
  });
});
