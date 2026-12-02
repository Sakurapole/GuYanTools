export const TASK_SWITCHER_MODES = ['grid', 'horizontal', 'stage-manager'] as const;

export type TaskSwitcherMode = (typeof TASK_SWITCHER_MODES)[number];

const STORAGE_KEY = 'guyantools.task-switcher.mode';
type ModeStorage = Pick<Storage, 'getItem' | 'setItem'>;

function getBrowserStorage(): ModeStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export function getNextTaskSwitcherMode(mode: TaskSwitcherMode): TaskSwitcherMode {
  const index = TASK_SWITCHER_MODES.indexOf(mode);
  return TASK_SWITCHER_MODES[(index + 1) % TASK_SWITCHER_MODES.length];
}

export function readTaskSwitcherMode(storage = getBrowserStorage()): TaskSwitcherMode {
  try {
    const saved = storage?.getItem(STORAGE_KEY);
    return TASK_SWITCHER_MODES.find((mode) => mode === saved) ?? 'grid';
  } catch {
    return 'grid';
  }
}

export function writeTaskSwitcherMode(mode: TaskSwitcherMode, storage = getBrowserStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, mode);
  } catch {
    // The selected mode remains available for the current session.
  }
}
