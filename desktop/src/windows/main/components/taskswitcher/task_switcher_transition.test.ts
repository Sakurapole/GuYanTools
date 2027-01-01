import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HOST_OVERLAY_FADE_MS,
  TASK_SWITCHER_ENTER_MS,
  TASK_SWITCHER_LEAVE_MS,
  TASK_SWITCHER_TRANSITION_MS,
  getHostOverlayTransitionDuration,
  getHostOverlayTransitionName,
  getTaskCardMove,
  isTaskSwitcherMounted,
  runAfterTaskSwitcherClose,
} from './task_switcher_transition';
import { getTaskSwitcherVortexFocus } from './task_switcher_particles';
import {
  captureTaskSwitcherContentLeaveState,
  createTaskSwitcherContentParticles,
  shouldIgnoreTaskSwitcherCaptureElement,
  stepTaskSwitcherContentParticles,
} from './task_switcher_content_particles';

describe('task switcher transition state', () => {
  it('rotates between stage-manager lists with a reduced-motion fallback', () => {
    const component = readFileSync(
      resolve(process.cwd(), 'src/windows/main/components/taskswitcher/TaskSwitcher.vue'),
      'utf8'
    );
    const styles = readFileSync(
      resolve(process.cwd(), 'src/windows/main/components/taskswitcher/task_switcher.scss'),
      'utf8'
    );

    expect(component.replace(/\s+/g, ' ')).toContain(
      '<Transition name="task-switcher__rail-switch" mode="out-in"'
    );
    expect(component).toContain('key="entries"');
    expect(component).toContain('key="tasks"');
    expect(styles).toContain('.task-switcher__rail-switch-enter-from');
    expect(styles).toContain('rotateY(-180deg)');
    expect(styles).toContain('rotateY(180deg)');
    expect(styles).not.toContain('rotateY(-360deg)');
    expect(styles).not.toContain('rotateY(360deg)');
    expect(styles).toContain('.task-switcher__rail-switch-enter-active');
    expect(styles).toContain('@container style(--gt-motion-preference: reduce)');
  });

  it('mounts before opening and stays mounted until the closing transition ends', () => {
    expect(isTaskSwitcherMounted(false)).toBe(false);
    expect(isTaskSwitcherMounted(true)).toBe(true);
  });

  it('opens a host overlay synchronously without waiting for an animation frame', () => {
    const component = readFileSync(
      resolve(process.cwd(), 'src/windows/main/components/taskswitcher/TaskSwitcher.vue'),
      'utf8'
    );

    expect(component).toMatch(
      /if \(props\.overlayControlled\) \{\s*open\.value = true;\s*return;\s*\}/
    );
  });

  it('configures swirling particle vortex durations for enter and leave while keeping non-switcher overlays fast', () => {
    expect(TASK_SWITCHER_ENTER_MS).toBe(240);
    expect(TASK_SWITCHER_LEAVE_MS).toBe(160);
    expect(TASK_SWITCHER_TRANSITION_MS).toBe(TASK_SWITCHER_LEAVE_MS);

    expect(getHostOverlayTransitionName('task-switcher')).toBe('host-overlay-vortex');
    expect(getHostOverlayTransitionName('task-manager')).toBe('host-overlay-fade');
    expect(getHostOverlayTransitionName('plugin-app-menu')).toBe('host-overlay-fade');

    expect(getHostOverlayTransitionDuration('task-switcher', false)).toEqual({
      enter: TASK_SWITCHER_ENTER_MS,
      leave: TASK_SWITCHER_LEAVE_MS,
    });
    expect(getHostOverlayTransitionDuration('task-manager', false)).toEqual({
      enter: HOST_OVERLAY_FADE_MS,
      leave: HOST_OVERLAY_FADE_MS,
    });
    expect(getHostOverlayTransitionDuration('task-switcher', true)).toEqual({
      enter: 1,
      leave: 1,
    });
  });

  it('wires particle canvas and vortex classes in OverlayApp and TaskSwitcher', () => {
    const overlayApp = readFileSync(
      resolve(process.cwd(), 'src/windows/main/OverlayApp.vue'),
      'utf8'
    );
    const taskSwitcher = readFileSync(
      resolve(process.cwd(), 'src/windows/main/components/taskswitcher/TaskSwitcher.vue'),
      'utf8'
    );
    const styles = readFileSync(
      resolve(process.cwd(), 'src/windows/main/components/taskswitcher/task_switcher.scss'),
      'utf8'
    );

    expect(overlayApp).toContain('<TaskSwitcherParticleCanvas');
    expect(taskSwitcher).toContain('<TaskSwitcherParticleCanvas');
    expect(styles).toContain('.host-overlay-vortex-enter-from');
    expect(styles).toContain('.host-overlay-vortex-leave-to');
    expect(styles).toContain('.host-overlay-vortex-enter-from .task-switcher__rail.is-open');
    expect(styles).toContain('.host-overlay-vortex-leave-to .task-switcher__rail.is-open');
  });

  it('skips unrelated canvas elements while capturing switcher content', () => {
    expect(shouldIgnoreTaskSwitcherCaptureElement(document.createElement('canvas'))).toBe(true);
    expect(shouldIgnoreTaskSwitcherCaptureElement(document.createElement('div'))).toBe(false);
  });

  it('calculates the inverse position and size for tab layout movement', () => {
    expect(
      getTaskCardMove(
        { left: 120, top: 80, width: 240, height: 135 },
        { left: 40, top: 20, width: 360, height: 202.5 }
      )
    ).toEqual({ x: 80, y: 60, scaleX: 2 / 3, scaleY: 2 / 3 });
  });

  it('ignores DOM event values instead of invoking them as close callbacks', () => {
    expect(() => runAfterTaskSwitcherClose({ type: 'click' })).not.toThrow();
  });

  it('runs an actual callback after the exit transition', () => {
    let called = false;
    runAfterTaskSwitcherClose(() => {
      called = true;
    });
    expect(called).toBe(true);
  });
});

describe('task switcher content particles', () => {
  const focus = getTaskSwitcherVortexFocus(1440, 900, 'grid');

  function sampleSurface() {
    return {
      width: 1,
      height: 1,
      getContext: () => ({ getImageData: () => ({ data: [50, 100, 150, 255] }) }),
    } as unknown as HTMLCanvasElement;
  }

  it('centers grid content and uses the right rail for stage-manager', () => {
    expect(focus.cx).toBeCloseTo(720, 1);
    expect(getTaskSwitcherVortexFocus(1440, 900, 'stage-manager').cx).toBeGreaterThan(1200);
  });

  it('assembles only sampled pixels at their original position and color', () => {
    const particles = createTaskSwitcherContentParticles(sampleSurface(), focus, 42);
    stepTaskSwitcherContentParticles(particles, 'entering', 1, focus);
    expect(particles).toHaveLength(1);
    expect(particles[0]).toMatchObject({
      x: 0.5,
      y: 0.5,
      red: 50,
      green: 100,
      blue: 150,
      alpha: 1,
      scale: 1,
      rotation: 0,
    });
  });

  it('disperses from the current position when interrupted mid-entry', () => {
    const particles = createTaskSwitcherContentParticles(sampleSurface(), focus, 42);
    stepTaskSwitcherContentParticles(particles, 'entering', 0.45, focus);
    const { x, y, alpha } = particles[0];
    captureTaskSwitcherContentLeaveState(particles, focus);
    stepTaskSwitcherContentParticles(particles, 'leaving', 0, focus);
    expect(particles[0]).toMatchObject({ x, y, alpha });
    stepTaskSwitcherContentParticles(particles, 'leaving', 1, focus);
    expect(particles[0].alpha).toBe(0);
  });
});
