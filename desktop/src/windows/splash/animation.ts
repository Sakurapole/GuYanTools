import type { AppLanguage } from '@/contracts/app_config';
import type {
  SplashAnimationCatalogPayload,
  SplashAnimationDescriptor,
  SplashAnimationSelectionMode,
  SplashStartupProgressPayload,
  SplashStartupStageId,
} from '@/contracts/splash';

export type SplashAnimationPhase = 'scatter' | 'forming' | 'ready';

export const BUILTIN_SPLASH_ANIMATIONS: readonly SplashAnimationDescriptor[] = [
  {
    id: 'builtin.voxel',
    title: 'Voxel GY Tools',
    description: '3D voxel logo with scatter and formation choreography',
    effect: 'voxel',
    source: 'builtin',
    primaryColor: '#66ccff',
    secondaryColor: '#8ad9ff',
    logo: 'GY Tools',
    tagline: 'Move pointer for 3D parallax',
  },
  {
    id: 'builtin.orbit',
    title: 'Orbit Core',
    description: 'Orbital rings and a compact glowing core',
    effect: 'orbit',
    source: 'builtin',
    primaryColor: '#7c8cff',
    secondaryColor: '#66e0ff',
    logo: 'GY Tools',
    tagline: 'Connecting your workspace',
  },
  {
    id: 'builtin.aurora',
    title: 'Aurora Field',
    description: 'Layered aurora ribbons around the startup mark',
    effect: 'aurora',
    source: 'builtin',
    primaryColor: '#7ee7c8',
    secondaryColor: '#8aa8ff',
    logo: 'GY Tools',
    tagline: 'Preparing a calm workspace',
  },
] as const;

export function getBuiltinSplashAnimationCatalog(): SplashAnimationDescriptor[] {
  return BUILTIN_SPLASH_ANIMATIONS.map((animation) => ({ ...animation }));
}

export function resolveSplashAnimation(
  catalog: readonly SplashAnimationDescriptor[],
  mode: SplashAnimationSelectionMode = 'random',
  animationId?: string,
  random = Math.random
): SplashAnimationDescriptor {
  const available = catalog.length ? [...catalog] : getBuiltinSplashAnimationCatalog();
  if (mode === 'specific') {
    return (
      available.find((animation) => animation.id === animationId) ??
      available.find((animation) => animation.source === 'builtin') ??
      available[0]
    );
  }
  return available[Math.floor(Math.max(0, Math.min(0.999999, random())) * available.length)] ?? available[0];
}

export function createSplashAnimationCatalog(
  pluginAnimations: readonly SplashAnimationDescriptor[] = [],
  mode: SplashAnimationSelectionMode = 'random',
  animationId?: string
): SplashAnimationCatalogPayload {
  const animations = [...getBuiltinSplashAnimationCatalog(), ...pluginAnimations];
  return { mode, animationId, animations };
}

export interface SplashStartupStageDefinition {
  id: SplashStartupStageId;
  percent: number;
  animationTarget: number;
  phase: SplashAnimationPhase;
  ready: boolean;
  label: Record<AppLanguage, string>;
}

export const SPLASH_SCATTER_END_PROGRESS = 0.16;
export const SPLASH_PARTICLE_FORMATION_SPAN = 0.22;
export const SPLASH_VERSION_REVEAL_PROGRESS = 0.15;
export const SPLASH_VERSION_FADE_IN_MS = 360;
export const SPLASH_VERSION_FALLBACK_MS = 650;
export const SPLASH_SCATTER_END_MS = 520;
export const SPLASH_MIN_CHOREOGRAPHY_MS = 2350;
export const SPLASH_FORMATION_READY_MS = SPLASH_MIN_CHOREOGRAPHY_MS;
export const SPLASH_EXIT_FADE_DELAY_MS = 260;
export const SPLASH_EXIT_DURATION_MS = 910;

export const SPLASH_STARTUP_STAGES: readonly SplashStartupStageDefinition[] = [
  {
    id: 'database-config',
    percent: 10,
    animationTarget: 0.1,
    phase: 'scatter',
    ready: false,
    label: {
      zh: '正在加载数据库与系统配置...',
      en: 'Loading database & app config...',
    },
  },
  {
    id: 'android-toolchain',
    percent: 22,
    animationTarget: 0.22,
    phase: 'forming',
    ready: false,
    label: {
      zh: '正在检测 Android 工具链...',
      en: 'Checking Android toolchain...',
    },
  },
  {
    id: 'core-services',
    percent: 36,
    animationTarget: 0.36,
    phase: 'forming',
    ready: false,
    label: {
      zh: '正在初始化待办与远程连接服务...',
      en: 'Starting Todo, SSH & FTP hosts...',
    },
  },
  {
    id: 'plugin-host',
    percent: 52,
    animationTarget: 0.52,
    phase: 'forming',
    ready: false,
    label: {
      zh: '正在加载插件宿主与扩展...',
      en: 'Loading plugin host & extensions...',
    },
  },
  {
    id: 'clipboard-shortcuts',
    percent: 66,
    animationTarget: 0.66,
    phase: 'forming',
    ready: false,
    label: {
      zh: '正在启动云剪贴板与全局快捷键...',
      en: 'Starting clipboard & shortcuts...',
    },
  },
  {
    id: 'webview-updater',
    percent: 78,
    animationTarget: 0.78,
    phase: 'forming',
    ready: false,
    label: {
      zh: '正在配置 WebView 会话与自动更新...',
      en: 'Configuring WebView & updater...',
    },
  },
  {
    id: 'main-window-load',
    percent: 88,
    animationTarget: 0.88,
    phase: 'forming',
    ready: false,
    label: {
      zh: '正在加载主窗口界面资源...',
      en: 'Loading main window resources...',
    },
  },
  {
    id: 'main-renderer-mount',
    percent: 95,
    animationTarget: 0.95,
    phase: 'forming',
    ready: false,
    label: {
      zh: '正在挂载主界面路由与组件...',
      en: 'Mounting main UI & stores...',
    },
  },
  {
    id: 'ready',
    percent: 100,
    animationTarget: 1,
    phase: 'ready',
    ready: true,
    label: {
      zh: '应用启动完成，准备就绪',
      en: 'Application ready',
    },
  },
] as const;

const STAGE_DEFINITION_MAP = new Map<SplashStartupStageId, SplashStartupStageDefinition>(
  SPLASH_STARTUP_STAGES.map((stage) => [stage.id, stage])
);

const STAGE_INDEX_MAP = new Map<SplashStartupStageId, number>(
  SPLASH_STARTUP_STAGES.map((stage, index) => [stage.id, index])
);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function easeInOutQuart(value: number): number {
  const x = clamp(value, 0, 1);
  return x < 0.5 ? 8 * x * x * x * x : 1 - (-2 * x + 2) ** 4 / 2;
}

function resolveStageFloorPercent(stageIndex: number): number {
  if (stageIndex <= 0) return 0;
  return SPLASH_STARTUP_STAGES[stageIndex - 1]?.percent ?? 0;
}

function resolveStageFloorTarget(stageIndex: number): number {
  if (stageIndex <= 0) return 0;
  return SPLASH_STARTUP_STAGES[stageIndex - 1]?.animationTarget ?? 0;
}

export function createSplashStartupProgress(
  stage: SplashStartupStageId = 'database-config',
  percentOverride?: number
): SplashStartupProgressPayload {
  const stageIndex = STAGE_INDEX_MAP.get(stage) ?? 0;
  const definition = SPLASH_STARTUP_STAGES[stageIndex] ?? SPLASH_STARTUP_STAGES[0];

  if (definition.ready) {
    return {
      stage: definition.id,
      percent: 100,
      ready: true,
    };
  }

  const floorPercent = resolveStageFloorPercent(stageIndex);
  const resolvedPercent =
    percentOverride === undefined || !Number.isFinite(percentOverride)
      ? definition.percent
      : clamp(Math.round(percentOverride), Math.min(definition.percent, floorPercent + 1), 99);

  return {
    stage: definition.id,
    percent: resolvedPercent,
    ready: false,
  };
}

export function advanceSplashStartupProgress(
  current: SplashStartupProgressPayload,
  nextStageOrPayload: SplashStartupStageId | SplashStartupProgressPayload,
  percentOverride?: number
): SplashStartupProgressPayload {
  if (current.ready) {
    return current;
  }

  const nextStageId =
    typeof nextStageOrPayload === 'string' ? nextStageOrPayload : nextStageOrPayload.stage;
  const rawPercentOverride =
    typeof nextStageOrPayload === 'string' ? percentOverride : nextStageOrPayload.percent;

  const currentStageIndex = STAGE_INDEX_MAP.get(current.stage) ?? 0;
  const nextStageIndex = STAGE_INDEX_MAP.get(nextStageId);
  if (nextStageIndex === undefined || nextStageIndex < currentStageIndex) {
    return current;
  }

  const candidate = createSplashStartupProgress(nextStageId, rawPercentOverride);
  if (candidate.percent < current.percent) {
    if (nextStageIndex === currentStageIndex) {
      return current;
    }
    return {
      ...candidate,
      percent: current.percent,
    };
  }
  return candidate;
}

// Convert the active startup stage and sub-stage percentage into a normalized (0..1) 3D animation ceiling.
export function getSplashStageAnimationTarget(progress: SplashStartupProgressPayload): number {
  if (progress.ready) {
    return 1;
  }

  const stageIndex = STAGE_INDEX_MAP.get(progress.stage);
  if (stageIndex === undefined) {
    return clamp(progress.percent / 100, 0, 0.99);
  }

  const definition = SPLASH_STARTUP_STAGES[stageIndex];
  const floorPercent = resolveStageFloorPercent(stageIndex);
  const floorTarget = resolveStageFloorTarget(stageIndex);

  if (progress.percent <= floorPercent) {
    return clamp(Math.max(floorTarget, progress.percent / 100), 0, 0.99);
  }
  if (progress.percent >= definition.percent) {
    return clamp(Math.max(definition.animationTarget, progress.percent / 100), 0, 0.99);
  }

  const span = Math.max(1, definition.percent - floorPercent);
  const ratio = (progress.percent - floorPercent) / span;
  const interpolated = floorTarget + (definition.animationTarget - floorTarget) * ratio;
  return clamp(interpolated, 0, 0.99);
}

// Advance normalized 3D animation progress (0..1) toward the real startup stage ceiling.
// Never exceeds the active startup stage target, while capping per-frame velocity on fast warm starts.
export function stepSplashAnimationProgress(
  currentProgress: number,
  startupProgress: SplashStartupProgressPayload,
  deltaFrames = 1
): number {
  const target = getSplashStageAnimationTarget(startupProgress);
  const clampedCurrent = clamp(currentProgress, 0, 1);
  if (clampedCurrent >= target) {
    return clampedCurrent;
  }

  const dt = clamp(deltaFrames, 0.25, 2.5);
  const gap = target - clampedCurrent;
  const proportionalRate = Math.max(0.0042, gap * 0.14);

  const baseFrameBudget = 16.667 / SPLASH_MIN_CHOREOGRAPHY_MS;
  let maxRatePerFrame = baseFrameBudget * 1.12;
  if (clampedCurrent < SPLASH_SCATTER_END_PROGRESS) {
    maxRatePerFrame = baseFrameBudget * 0.9;
  } else if (startupProgress.ready && clampedCurrent >= 0.85) {
    maxRatePerFrame = baseFrameBudget * 1.55;
  } else if (startupProgress.ready) {
    maxRatePerFrame = baseFrameBudget * 1.32;
  }

  const step = Math.min(proportionalRate, maxRatePerFrame) * dt;
  const next = clampedCurrent + step;
  return next >= target - 0.002 ? target : next;
}

export function getDisplayedSplashPercent(
  animationProgress: number,
  startupProgress: SplashStartupProgressPayload
): number {
  const ceiling = clamp(Math.round(startupProgress.percent), 0, 100);
  const animated = Math.round(clamp(animationProgress, 0, 1) * 100);
  return Math.min(ceiling, animated);
}

// Legacy-compatible progress stepping helper for integer percent counters (0..100).
export function stepDisplayedSplashProgress(
  displayedPercent: number,
  targetPercent: number,
  deltaFrames = 1
): number {
  const safeTarget = clamp(targetPercent, 0, 100);
  const safeCurrent = clamp(displayedPercent, 0, safeTarget);
  if (safeCurrent >= safeTarget) {
    return safeTarget;
  }

  const syntheticStage: SplashStartupProgressPayload =
    safeTarget >= 100
      ? createSplashStartupProgress('ready')
      : {
          stage: 'main-renderer-mount',
          percent: safeTarget,
          ready: false,
        };
  const nextNormalized = stepSplashAnimationProgress(
    safeCurrent / 100,
    syntheticStage,
    deltaFrames
  );
  return clamp(nextNormalized * 100, safeCurrent, safeTarget);
}

export function getSplashAnimationPhase(
  animationProgress: number,
  startupReady = true
): SplashAnimationPhase {
  if (animationProgress > 1) {
    if (animationProgress < SPLASH_SCATTER_END_MS) return 'scatter';
    if (animationProgress < SPLASH_FORMATION_READY_MS) return 'forming';
    return 'ready';
  }

  const progress = clamp(animationProgress, 0, 1);
  if (progress < SPLASH_SCATTER_END_PROGRESS) {
    return 'scatter';
  }
  if (progress < 1 || !startupReady) {
    return 'forming';
  }
  return 'ready';
}

// Map horizontal (nx: 0..1) and depth (nz: 0..1) voxel coordinates to the normalized startup progress
// at which each particle detaches from the deep-space scatter cloud and spirals into the 3D wordmark.
export function getSplashParticleReleaseThreshold(nx: number, nz: number, jitter = 0): number {
  const clampedNx = clamp(nx, 0, 1);
  const clampedNz = clamp(nz, 0, 1);
  const clampedJitter = clamp(jitter, 0, 1);
  return (
    SPLASH_SCATTER_END_PROGRESS + clampedNx * 0.52 + clampedNz * 0.06 + clampedJitter * 0.04
  );
}

// Compute per-particle normalized convergence progress (0..1) from global stage-driven animation progress.
// Guarantees 0 during early scatter and strictly 1 for every particle once animationProgress reaches 1.
export function getSplashParticleFormationProgress(
  animationProgress: number,
  releaseThreshold: number,
  formationSpan = SPLASH_PARTICLE_FORMATION_SPAN
): number {
  const clampedProgress = clamp(animationProgress, 0, 1);
  const clampedRelease = clamp(releaseThreshold, 0, 0.95);
  if (clampedProgress <= clampedRelease) {
    return 0;
  }
  const effectiveSpan = Math.max(0.04, Math.min(formationSpan, 1 - clampedRelease));
  return clamp((clampedProgress - clampedRelease) / effectiveSpan, 0, 1);
}

// Drive 3D camera dolly and rotation fly-in directly from real stage-synced animation progress.
export function getSplashCameraIntroProgress(animationProgress: number): number {
  return easeInOutQuart((clamp(animationProgress, 0, 1) - 0.1) / 0.86);
}

export function getSplashFloatBlend(animationProgress: number): number {
  return clamp((clamp(animationProgress, 0, 1) - 0.68) / 0.32, 0, 1);
}

export function getSplashAmbientIntensity(animationProgress: number): {
  glowFactor: number;
  ringFactor: number;
} {
  const p = clamp(animationProgress, 0, 1);
  return {
    glowFactor: clamp(0.18 + p * 1.15, 0.18, 1),
    ringFactor: clamp(0.2 + p * 1.25, 0.2, 1),
  };
}

export function getFallbackSplashStartupProgress(elapsedMs: number): SplashStartupProgressPayload {
  const raw = clamp(elapsedMs / SPLASH_MIN_CHOREOGRAPHY_MS, 0, 1);
  const easedPercent = Math.round((1 - (1 - raw) ** 2.1) * 100);
  if (easedPercent >= 100) {
    return createSplashStartupProgress('ready');
  }
  let matched = SPLASH_STARTUP_STAGES[0];
  for (const stage of SPLASH_STARTUP_STAGES) {
    if (!stage.ready && easedPercent >= stage.percent) {
      matched = stage;
    }
  }
  return {
    stage: matched.id,
    percent: Math.max(matched.percent, Math.min(99, easedPercent)),
    ready: false,
  };
}

export function getSplashLoadingStatus(
  progress: SplashStartupProgressPayload,
  options?: {
    language?: AppLanguage;
    displayedPercent?: number;
    isEntering?: boolean;
    isExiting?: boolean;
  }
): string {
  const language: AppLanguage = options?.language === 'en' ? 'en' : 'zh';
  if (options?.isExiting || options?.isEntering) {
    return language === 'en' ? 'Launching GY Tools...' : '正在进入 GY Tools...';
  }

  // Match the status label to the visual stage when animation progress is still catching up to a burst of fast stages.
  if (options?.displayedPercent !== undefined) {
    const rounded = Math.round(options.displayedPercent);
    const activeStageIndex = STAGE_INDEX_MAP.get(progress.stage) ?? 0;
    const activeFloorPercent = resolveStageFloorPercent(activeStageIndex);

    if (rounded < progress.percent && (progress.ready || rounded <= activeFloorPercent)) {
      const nonReadyStages = SPLASH_STARTUP_STAGES.filter((stage) => !stage.ready);
      const matchedStage =
        nonReadyStages.find((stage) => stage.percent >= rounded) ??
        nonReadyStages[nonReadyStages.length - 1] ??
        SPLASH_STARTUP_STAGES[0];
      return matchedStage.label[language];
    }
  }

  const definition = STAGE_DEFINITION_MAP.get(progress.stage) ?? SPLASH_STARTUP_STAGES[0];
  return definition.label[language];
}

export function shouldRevealSplashVersion(animationProgress: number, elapsedMs = 0): boolean {
  if (animationProgress > 1) {
    return animationProgress >= SPLASH_VERSION_FADE_IN_MS;
  }
  return (
    animationProgress >= SPLASH_VERSION_REVEAL_PROGRESS || elapsedMs >= SPLASH_VERSION_FALLBACK_MS
  );
}

export function formatSplashVersionTag(rawVersion?: string | null): string {
  const trimmed = rawVersion?.trim() ?? '';
  if (!trimmed) return 'v0.2.0';
  return trimmed.startsWith('v') || trimmed.startsWith('V')
    ? `v${trimmed.slice(1)}`
    : `v${trimmed}`;
}

export function getSplashExitProgress(elapsedMs: number): number {
  return clamp(elapsedMs / SPLASH_EXIT_DURATION_MS, 0, 1);
}

export function getSplashWindowExitOpacity(elapsedMs: number): number {
  if (elapsedMs <= SPLASH_EXIT_FADE_DELAY_MS) return 1;
  if (elapsedMs >= SPLASH_EXIT_DURATION_MS) return 0;
  const fadeSpan = Math.max(1, SPLASH_EXIT_DURATION_MS - SPLASH_EXIT_FADE_DELAY_MS);
  const t = clamp((elapsedMs - SPLASH_EXIT_FADE_DELAY_MS) / fadeSpan, 0, 1);
  const eased = t * t * (3 - 2 * t);
  return clamp(1 - eased, 0, 1);
}
