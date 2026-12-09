import type { AppLanguage } from '@/contracts/app_config';
import type { SplashStartupProgressPayload, SplashStartupStageId } from '@/contracts/splash';

export type SplashAnimationPhase = 'scatter' | 'forming' | 'ready';

export interface SplashStartupStageDefinition {
  id: SplashStartupStageId;
  percent: number;
  ready: boolean;
  label: Record<AppLanguage, string>;
}

export const SPLASH_SCATTER_END_MS = 520;
export const SPLASH_VERSION_FADE_IN_MS = 360;
export const SPLASH_FORMATION_READY_MS = 2550;
export const SPLASH_EXIT_FADE_DELAY_MS = 260;
export const SPLASH_EXIT_DURATION_MS = 910;

export const SPLASH_STARTUP_STAGES: readonly SplashStartupStageDefinition[] = [
  {
    id: 'database-config',
    percent: 10,
    ready: false,
    label: {
      zh: '正在加载数据库与系统配置...',
      en: 'Loading database & app config...',
    },
  },
  {
    id: 'android-toolchain',
    percent: 22,
    ready: false,
    label: {
      zh: '正在检测 Android 工具链...',
      en: 'Checking Android toolchain...',
    },
  },
  {
    id: 'core-services',
    percent: 36,
    ready: false,
    label: {
      zh: '正在初始化待办与远程连接服务...',
      en: 'Starting Todo, SSH & FTP hosts...',
    },
  },
  {
    id: 'plugin-host',
    percent: 52,
    ready: false,
    label: {
      zh: '正在加载插件宿主与扩展...',
      en: 'Loading plugin host & extensions...',
    },
  },
  {
    id: 'clipboard-shortcuts',
    percent: 66,
    ready: false,
    label: {
      zh: '正在启动云剪贴板与全局快捷键...',
      en: 'Starting clipboard & shortcuts...',
    },
  },
  {
    id: 'webview-updater',
    percent: 78,
    ready: false,
    label: {
      zh: '正在配置 WebView 会话与自动更新...',
      en: 'Configuring WebView & updater...',
    },
  },
  {
    id: 'main-window-load',
    percent: 88,
    ready: false,
    label: {
      zh: '正在加载主窗口界面资源...',
      en: 'Loading main window resources...',
    },
  },
  {
    id: 'main-renderer-mount',
    percent: 95,
    ready: false,
    label: {
      zh: '正在挂载主界面路由与组件...',
      en: 'Mounting main UI & stores...',
    },
  },
  {
    id: 'ready',
    percent: 100,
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

export function getSplashAnimationPhase(elapsedMs: number): SplashAnimationPhase {
  if (elapsedMs < SPLASH_SCATTER_END_MS) return 'scatter';
  if (elapsedMs < SPLASH_FORMATION_READY_MS) return 'forming';
  return 'ready';
}

export function createSplashStartupProgress(
  stage: SplashStartupStageId = 'database-config'
): SplashStartupProgressPayload {
  const definition = STAGE_DEFINITION_MAP.get(stage) ?? SPLASH_STARTUP_STAGES[0];
  return {
    stage: definition.id,
    percent: definition.percent,
    ready: definition.ready,
  };
}

export function advanceSplashStartupProgress(
  current: SplashStartupProgressPayload,
  nextStage: SplashStartupStageId
): SplashStartupProgressPayload {
  const candidate = createSplashStartupProgress(nextStage);
  if (candidate.percent < current.percent) {
    return current;
  }
  return candidate;
}

export function stepDisplayedSplashProgress(
  displayedPercent: number,
  targetPercent: number,
  deltaFrames = 1
): number {
  const clampedTarget = Math.max(0, Math.min(Math.round(targetPercent), 100));
  const clampedCurrent = Math.max(0, Math.min(displayedPercent, clampedTarget));
  if (clampedCurrent >= clampedTarget) {
    return clampedTarget;
  }
  const gap = clampedTarget - clampedCurrent;
  const step = Math.max(0.75, gap * 0.16) * Math.max(0.25, deltaFrames);
  const next = clampedCurrent + step;
  return next >= clampedTarget - 0.35 ? clampedTarget : next;
}

export function getFallbackSplashStartupProgress(elapsedMs: number): SplashStartupProgressPayload {
  const raw = Math.max(0, Math.min(elapsedMs / SPLASH_FORMATION_READY_MS, 1));
  const easedPercent = Math.round((1 - (1 - raw) ** 2.3) * 100);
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

  // Avoid showing the final ready text while the visual counter is still catching up to 100%
  if (
    progress.ready &&
    options?.displayedPercent !== undefined &&
    Math.round(options.displayedPercent) < 100
  ) {
    const rounded = Math.round(options.displayedPercent);
    let activeStage = SPLASH_STARTUP_STAGES[0];
    for (const stage of SPLASH_STARTUP_STAGES) {
      if (!stage.ready && stage.percent <= rounded) {
        activeStage = stage;
      }
    }
    return activeStage.label[language];
  }

  const definition = STAGE_DEFINITION_MAP.get(progress.stage) ?? SPLASH_STARTUP_STAGES[0];
  return definition.label[language];
}

export function shouldRevealSplashVersion(elapsedMs: number): boolean {
  return elapsedMs >= SPLASH_VERSION_FADE_IN_MS;
}

export function formatSplashVersionTag(rawVersion?: string | null): string {
  const trimmed = rawVersion?.trim() ?? '';
  if (!trimmed) return 'v0.1.0';
  return trimmed.startsWith('v') || trimmed.startsWith('V')
    ? `v${trimmed.slice(1)}`
    : `v${trimmed}`;
}

export function getSplashExitProgress(elapsedMs: number): number {
  return Math.max(0, Math.min(elapsedMs / SPLASH_EXIT_DURATION_MS, 1));
}

export function getSplashWindowExitOpacity(elapsedMs: number): number {
  if (elapsedMs <= SPLASH_EXIT_FADE_DELAY_MS) return 1;
  if (elapsedMs >= SPLASH_EXIT_DURATION_MS) return 0;
  const fadeSpan = Math.max(1, SPLASH_EXIT_DURATION_MS - SPLASH_EXIT_FADE_DELAY_MS);
  const t = Math.max(0, Math.min((elapsedMs - SPLASH_EXIT_FADE_DELAY_MS) / fadeSpan, 1));
  const eased = t * t * (3 - 2 * t);
  return Math.max(0, Math.min(1, 1 - eased));
}
