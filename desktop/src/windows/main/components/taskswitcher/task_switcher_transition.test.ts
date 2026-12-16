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
import {
  captureParticlesForLeave,
  createTaskSwitcherParticles,
  getTaskSwitcherParticleCount,
  getTaskSwitcherVortexFocus,
  getVortexArcEnvelope,
  resolveTaskSwitcherParticlePalette,
  stepTaskSwitcherParticles,
} from './task_switcher_particles';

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
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)');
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
    expect(TASK_SWITCHER_ENTER_MS).toBe(520);
    expect(TASK_SWITCHER_LEAVE_MS).toBe(420);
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

describe('task switcher swirling particle physics', () => {
  it('places the vortex focus at the viewport center for grid/horizontal and on the right rail for stage-manager', () => {
    const gridFocus = getTaskSwitcherVortexFocus(1440, 900, 'grid');
    const railFocus = getTaskSwitcherVortexFocus(1440, 900, 'stage-manager');

    expect(gridFocus.cx).toBeCloseTo(720, 1);
    expect(railFocus.cx).toBeGreaterThan(1200);
    expect(getTaskSwitcherParticleCount(1440, 900, 'grid')).toBeGreaterThanOrEqual(64);
    expect(resolveTaskSwitcherParticlePalette('dark').compositeMode).toBe('lighter');
    expect(resolveTaskSwitcherParticlePalette('light').compositeMode).toBe('source-over');
  });

  it('spirals particles inward to their anchors during enter and fades cleanly to zero at completion', () => {
    const focus = getTaskSwitcherVortexFocus(1280, 800, 'grid');
    const particles = createTaskSwitcherParticles(1280, 800, 'grid', 42);

    stepTaskSwitcherParticles(particles, focus, 'entering', 0.15);
    const earlyDist =
      particles.reduce((sum, p) => sum + Math.hypot(p.x - p.anchorX, p.y - p.anchorY), 0) /
      particles.length;
    const activeMid = particles.some((p) => p.alpha > 0.1);

    stepTaskSwitcherParticles(particles, focus, 'entering', 0.7);
    const lateDist =
      particles.reduce((sum, p) => sum + Math.hypot(p.x - p.anchorX, p.y - p.anchorY), 0) /
      particles.length;

    stepTaskSwitcherParticles(particles, focus, 'entering', 1);
    const maxEndAlpha = Math.max(...particles.map((p) => p.alpha));
    const endAnchorError = Math.max(
      ...particles.map((p) => Math.hypot(p.x - p.anchorX, p.y - p.anchorY))
    );

    expect(activeMid).toBe(true);
    expect(lateDist).toBeLessThan(earlyDist);
    expect(endAnchorError).toBeLessThan(0.01);
    expect(maxEndAlpha).toBe(0);
    expect(getVortexArcEnvelope('entering', 0.4)).toBeGreaterThan(0);
    expect(getVortexArcEnvelope('entering', 1)).toBe(0);
  });

  it('disperses particles outward with rotation during leave and preserves live coordinates on mid-enter interrupt', () => {
    const focus = getTaskSwitcherVortexFocus(1280, 800, 'horizontal');
    const particles = createTaskSwitcherParticles(1280, 800, 'horizontal', 99);

    stepTaskSwitcherParticles(particles, focus, 'entering', 0.45);
    const snapshotBeforeLeave = particles.map((p) => ({
      x: p.x,
      y: p.y,
      visible: p.hasPosition && p.alpha > 0.02,
    }));

    captureParticlesForLeave(particles, focus);
    particles.forEach((p, idx) => {
      if (snapshotBeforeLeave[idx].visible) {
        expect(p.x).toBeCloseTo(snapshotBeforeLeave[idx].x, 5);
        expect(p.y).toBeCloseTo(snapshotBeforeLeave[idx].y, 5);
      }
    });

    const startRadius =
      particles.reduce((sum, p) => sum + Math.hypot(p.x - focus.cx, p.y - focus.cy), 0) /
      particles.length;

    stepTaskSwitcherParticles(particles, focus, 'leaving', 0.75);
    const expandedRadius =
      particles.reduce((sum, p) => sum + Math.hypot(p.x - focus.cx, p.y - focus.cy), 0) /
      particles.length;

    stepTaskSwitcherParticles(particles, focus, 'leaving', 1);
    const maxLeaveEndAlpha = Math.max(...particles.map((p) => p.alpha));

    expect(expandedRadius).toBeGreaterThan(startRadius);
    expect(maxLeaveEndAlpha).toBe(0);
    expect(getVortexArcEnvelope('leaving', 1)).toBe(0);
  });
});
