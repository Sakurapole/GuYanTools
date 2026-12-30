export type MotionSurfaceId =
  | 'lattice'
  | 'transitionOverlay'
  | 'collectionMorph'
  | 'monetBackground'
  | 'uiMicroMotion'
  | 'settingsScroll';

export interface MotionSettingsState {
  reducedMotionSurfaces: Record<MotionSurfaceId, boolean>;
  followSystemReducedMotion: boolean;
  systemPrefersReducedMotion: boolean;
}

const DEFAULT_STATE: MotionSettingsState = {
  reducedMotionSurfaces: {
    lattice: false,
    transitionOverlay: false,
    collectionMorph: false,
    monetBackground: false,
    uiMicroMotion: false,
    settingsScroll: false,
  },
  followSystemReducedMotion: false,
  systemPrefersReducedMotion: false,
};

export function useMotionSettingsStore<T>(selector: (state: MotionSettingsState) => T): T {
  return selector(DEFAULT_STATE);
}

export const resolveReducedMotion = (
  state: Pick<
    MotionSettingsState,
    'reducedMotionSurfaces' | 'followSystemReducedMotion' | 'systemPrefersReducedMotion'
  >,
  surface: MotionSurfaceId
): boolean =>
  state.reducedMotionSurfaces[surface] ||
  (state.followSystemReducedMotion && state.systemPrefersReducedMotion);
