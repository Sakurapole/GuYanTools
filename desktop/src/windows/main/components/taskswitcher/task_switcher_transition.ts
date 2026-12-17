import type { HostOverlayState } from '@/contracts/host_overlay';

export const TASK_SWITCHER_ENTER_MS = 520;
export const TASK_SWITCHER_LEAVE_MS = 420;
export const TASK_SWITCHER_REVEAL_PROGRESS = 0.72;
export const TASK_SWITCHER_TRANSITION_MS = TASK_SWITCHER_LEAVE_MS;
export const HOST_OVERLAY_FADE_MS = 200;

export interface TaskCardRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function getTaskCardMove(from: TaskCardRectLike, to: TaskCardRectLike) {
  return {
    x: from.left - to.left,
    y: from.top - to.top,
    scaleX: from.width / Math.max(to.width, 1),
    scaleY: from.height / Math.max(to.height, 1),
  };
}

export function isTaskSwitcherMounted(rendered: boolean): boolean {
  return rendered;
}

export function runAfterTaskSwitcherClose(callback: unknown): void {
  if (typeof callback === 'function') callback();
}

export function getHostOverlayTransitionName(
  kind: HostOverlayState['kind'] | null | undefined
): string {
  return kind === 'task-switcher' ? 'host-overlay-vortex' : 'host-overlay-fade';
}

export function getHostOverlayTransitionDuration(
  kind: HostOverlayState['kind'] | null | undefined,
  reducedMotion = false
): { enter: number; leave: number } {
  if (reducedMotion) {
    return { enter: 1, leave: 1 };
  }
  if (kind === 'task-switcher') {
    return {
      enter: TASK_SWITCHER_ENTER_MS,
      leave: TASK_SWITCHER_LEAVE_MS,
    };
  }
  return {
    enter: HOST_OVERLAY_FADE_MS,
    leave: HOST_OVERLAY_FADE_MS,
  };
}
