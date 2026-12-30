import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TaskSwitcherParticleCanvas from './TaskSwitcherParticleCanvas.vue';
import {
  captureTaskSwitcherContent,
  createTaskSwitcherContentParticles,
} from './task_switcher_content_particles';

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
  const canvas: { getContext(id: '2d'): CanvasRenderingContext2D | null } = HTMLCanvasElement.prototype;
  vi.spyOn(canvas, 'getContext').mockReturnValue({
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
  it('does not load an entering particle pass or hide the live source', () => {
    const wrapper = enter();
    expect(capture).not.toHaveBeenCalled();
    expect(frame).not.toHaveBeenCalled();
    expect(source.hasAttribute(hidden)).toBe(false);
    wrapper.unmount();
  });

  it('keeps the source visible when a leave screenshot is unavailable', async () => {
    capture.mockResolvedValueOnce(null);
    const wrapper = mount(TaskSwitcherParticleCanvas, {
      props: { phase: 'leaving', mode: 'grid' },
    });
    await flushPromises();
    expect(frame).not.toHaveBeenCalled();
    expect(source.hasAttribute(hidden)).toBe(false);
    wrapper.unmount();
  });

  it('retains the particle pass for leaving', async () => {
    capture.mockResolvedValueOnce(document.createElement('canvas'));
    const wrapper = mount(TaskSwitcherParticleCanvas, {
      props: { phase: 'leaving', mode: 'grid' },
    });
    await flushPromises();
    expect(capture).toHaveBeenCalledOnce();
    expect(createTaskSwitcherContentParticles).toHaveBeenCalledOnce();
    expect(frame).toHaveBeenCalledOnce();
    expect(source.hasAttribute(hidden)).toBe(true);
    wrapper.unmount();
  });

  it('does not create content particles for an idle phase', () => {
    const wrapper = mount(TaskSwitcherParticleCanvas, { props: { phase: 'idle', mode: 'grid' } });
    expect(capture).not.toHaveBeenCalled();
    expect(createTaskSwitcherContentParticles).not.toHaveBeenCalled();
    expect(source.hasAttribute(hidden)).toBe(false);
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
