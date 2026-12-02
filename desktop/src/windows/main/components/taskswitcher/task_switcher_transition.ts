export const TASK_SWITCHER_TRANSITION_MS = 220;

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
