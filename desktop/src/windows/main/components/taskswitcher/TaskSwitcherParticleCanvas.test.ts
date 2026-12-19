import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TaskSwitcherParticleCanvas from './TaskSwitcherParticleCanvas.vue';
import {
  captureTaskSwitcherContent,
  createTaskSwitcherContentParticles,
} from './task_switcher_content_particles';
import { TASK_SWITCHER_ENTER_MS } from './task_switcher_transition';

vi.mock('./task_switcher_content_particles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./task_switcher_content_particles')>()),
  captureTaskSwitcherContent: vi.fn(),
  createTaskSwitcherContentParticles: vi.fn(() => [{ anchorX: 10, anchorY: 20 }]),
}));

const hidden = 'data-task-switcher-particle-hidden';
const capture = vi.mocked(captureTaskSwitcherContent);
const frame = vi.fn<(callback: FrameRequestCallback) => number>(() => 1);
let source: HTMLElement;

function enter() {
  return mount(TaskSwitcherParticleCanvas, { props: { phase: 'entering', mode: 'grid' } });
}

beforeEach(() => {
  source = document.createElement('section');
  source.setAttribute('data-task-switcher-particle-source', '');
  document.body.append(source);
  vi.stubGlobal('requestAnimationFrame', frame);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    save() {},
    setTransform() {},
    clearRect() {},
    restore() {},
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  source.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('task switcher particle handoff', () => {
  it('hides the live source before capture and reveals it only after assembly', async () => {
    const snapshot = Promise.withResolvers<HTMLCanvasElement>();
    let hiddenAtCapture = false;
    capture.mockImplementationOnce(() => {
      hiddenAtCapture = source.hasAttribute(hidden);
      return snapshot.promise;
    });
    const wrapper = enter();
    expect(hiddenAtCapture).toBe(true);
    expect(frame).not.toHaveBeenCalled();
    snapshot.resolve(document.createElement('canvas'));
    await flushPromises();
    expect(source.hasAttribute(hidden)).toBe(true);
    expect(frame).toHaveBeenCalledOnce();
    frame.mock.calls[0][0](performance.now() + TASK_SWITCHER_ENTER_MS);
    expect(source.hasAttribute(hidden)).toBe(false);
    wrapper.unmount();
  });

  it('reveals the source without an extra effect if the screenshot is unavailable', async () => {
    capture.mockResolvedValueOnce(null);
    const wrapper = enter();
    await flushPromises();
    expect(frame).not.toHaveBeenCalled();
    expect(source.hasAttribute(hidden)).toBe(false);
    wrapper.unmount();
  });

  it('keeps the source hidden and ignores late snapshots when closed during capture', async () => {
    const snapshot = Promise.withResolvers<HTMLCanvasElement>();
    capture.mockReturnValueOnce(snapshot.promise);
    const wrapper = enter();
    await wrapper.setProps({ phase: 'leaving' });
    snapshot.resolve(document.createElement('canvas'));
    await flushPromises();
    expect(createTaskSwitcherContentParticles).not.toHaveBeenCalled();
    expect(source.hasAttribute(hidden)).toBe(true);
    wrapper.unmount();
    expect(source.hasAttribute(hidden)).toBe(false);
  });

  it('shows the source immediately for reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const wrapper = enter();
    expect(capture).not.toHaveBeenCalled();
    expect(frame).not.toHaveBeenCalled();
    expect(source.hasAttribute(hidden)).toBe(false);
    wrapper.unmount();
  });
});
