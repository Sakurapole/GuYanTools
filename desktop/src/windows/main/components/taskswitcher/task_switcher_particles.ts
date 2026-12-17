import type { TaskSwitcherMode } from './task_switcher_mode';

export type TaskSwitcherParticlePhase = 'entering' | 'leaving' | 'idle';

export interface TaskSwitcherVortexFocus {
  cx: number;
  cy: number;
  maxRadius: number;
}

export function getTaskSwitcherVortexFocus(
  width: number,
  height: number,
  mode: TaskSwitcherMode
): TaskSwitcherVortexFocus {
  const w = Math.max(320, width);
  const h = Math.max(240, height);
  if (mode === 'stage-manager') {
    const railWidth = Math.min(340, Math.max(220, w - 24));
    const railHeight = Math.max(160, h - 64);
    return {
      cx: w - 12 - railWidth * 0.5,
      cy: 52 + railHeight * 0.48,
      maxRadius: Math.hypot(railWidth * 0.96, railHeight * 0.62),
    };
  }

  return {
    cx: w * 0.5,
    cy: h * (mode === 'horizontal' ? 0.5 : 0.49),
    maxRadius: Math.hypot(w * 0.56, h * (mode === 'horizontal' ? 0.48 : 0.52)),
  };
}
