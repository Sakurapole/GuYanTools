import type { BackgroundSourceInput } from '@/contracts/background';
import type { TaskSwitcherMode } from './task_switcher_mode';

export type CustomizableTaskSwitcherMode = Exclude<TaskSwitcherMode, 'stage-manager'>;
export type TaskSwitcherBackgrounds = Partial<
  Record<CustomizableTaskSwitcherMode, BackgroundSourceInput>
>;

export function getTaskSwitcherBackgroundTarget(
  mode: TaskSwitcherMode
): CustomizableTaskSwitcherMode | null {
  return mode === 'stage-manager' ? null : mode;
}

const STORAGE_KEY = 'guyantools.task-switcher.backgrounds';
type BackgroundStorage = Pick<Storage, 'getItem' | 'setItem'>;

function getBrowserStorage(): BackgroundStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeBackground(value: unknown): BackgroundSourceInput | undefined {
  if (!isRecord(value)) return undefined;
  const type = value.type;
  if (type !== 'color' && type !== 'image' && type !== 'video') return undefined;
  return {
    type,
    color: typeof value.color === 'string' ? value.color : '',
    image: typeof value.image === 'string' ? value.image : '',
    video: typeof value.video === 'string' ? value.video : '',
    backgroundStyle: isRecord(value.backgroundStyle) ? value.backgroundStyle : {},
  };
}

export function readTaskSwitcherBackgrounds(
  storage = getBrowserStorage()
): TaskSwitcherBackgrounds {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const grid = normalizeBackground(parsed.grid);
    const horizontal = normalizeBackground(parsed.horizontal);
    return {
      ...(grid ? { grid } : {}),
      ...(horizontal ? { horizontal } : {}),
    };
  } catch {
    return {};
  }
}

export function writeTaskSwitcherBackground(
  mode: CustomizableTaskSwitcherMode,
  background: BackgroundSourceInput,
  storage = getBrowserStorage()
): void {
  try {
    const backgrounds = readTaskSwitcherBackgrounds(storage);
    backgrounds[mode] = background;
    storage?.setItem(STORAGE_KEY, JSON.stringify(backgrounds));
  } catch {
    // The editor remains usable for this session if storage is unavailable.
  }
}

export function clearTaskSwitcherBackground(
  mode: CustomizableTaskSwitcherMode,
  storage = getBrowserStorage()
): void {
  try {
    const backgrounds = readTaskSwitcherBackgrounds(storage);
    delete backgrounds[mode];
    storage?.setItem(STORAGE_KEY, JSON.stringify(backgrounds));
  } catch {
    // Clearing is best-effort when browser storage is unavailable.
  }
}
