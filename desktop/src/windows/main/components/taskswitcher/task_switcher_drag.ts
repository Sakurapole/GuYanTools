export interface TaskSwitcherPointerTarget {
  closest(selector: string): Element | null;
}

export function shouldStartHorizontalTaskDrag(target: TaskSwitcherPointerTarget): boolean {
  return !target.closest('.task-switcher__card, .task-switcher__entry, .task-switcher__close');
}
