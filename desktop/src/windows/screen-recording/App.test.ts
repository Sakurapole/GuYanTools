// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScreenRecordingApi } from '@/contracts/screen_recording';
import App from './App.vue';

vi.mock('@/windows/app_surface', () => ({ applyAppSurface: vi.fn() }));
let unmount: () => void;
afterEach(() => {
  unmount?.();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function render(canSave = true) {
  const unsubscribe = vi.fn();
  const save = vi.fn<ScreenRecordingApi['save']>().mockResolvedValue('saved');
  const api: ScreenRecordingApi = {
    setup: async () => ({
      mediaUrl: 'https://recording.invalid/one.mp4',
      width: 500,
      height: 350,
      durationMs: 0,
      theme: 'dark',
      canSave,
      notice: '已恢复完整的录屏片段，请及时保存',
    }),
    save,
    onAppearanceChanged: () => unsubscribe,
  };
  vi.stubGlobal('screenRecording', api);
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(App);
  app.mount(root);
  unmount = () => app.unmount();
  await nextTick();
  await nextTick();
  const video = root.querySelector('video')!;
  return { root, video, save, unsubscribe };
}

it('uses the probed media dimensions and supports retry after a cancelled or failed save', async () => {
  const { root, video, save } = await render();
  expect(video.src).toBe('https://recording.invalid/one.mp4');
  expect(root.querySelector('a[download]')).toBeNull();
  expect(root.querySelector('canvas')).toBeNull();
  Object.defineProperties(video, {
    duration: { value: 62.3 },
    videoWidth: { value: 1920 },
    videoHeight: { value: 1080 },
  });
  video.dispatchEvent(new Event('loadedmetadata'));
  await nextTick();
  expect(root.textContent).toContain('00:01:02 · 1920 × 1080');
  const button =
    root.querySelector<HTMLElement>('gt-button[variant=primary]') ??
    Array.from(root.querySelectorAll<HTMLElement>('gt-button')).find((b) =>
      b.textContent?.includes('保存')
    )!;
  save.mockResolvedValueOnce('cancelled').mockRejectedValueOnce(new Error('denied'));
  for (const text of ['保存视频', '保存失败', '另存为']) {
    button.click();
    await nextTick();
    await nextTick();
    expect(root.textContent).toContain(text);
  }
  expect(save).toHaveBeenCalledTimes(3);
  expect(save.mock.calls.every((args) => args.length === 0)).toBe(true);
  root.querySelector<HTMLElement>('.scale')!.click();
  await nextTick();
  expect(root.querySelector('.player')?.classList.contains('original-size')).toBe(true);
});

it('allows recovery playback without file permissions and releases the appearance subscription', async () => {
  const { root, save, unsubscribe } = await render(false);
  expect(root.textContent).toContain('已恢复完整');
  expect(root.textContent).not.toContain('保存视频');
  expect(save).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('pagehide'));
  expect(unsubscribe).toHaveBeenCalledOnce();
});
