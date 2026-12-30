<template>
  <main
    id="splash-window"
    ref="splashContainerRef"
    class="splash-window"
    :class="[
      `splash-window--${theme}`,
      {
        'splash-window--exiting': isExitFading,
        'splash-window--standalone': !hasElectronBridge,
      },
    ]"
    role="region"
    :aria-label="language === 'en' ? 'GY Tools 3D Startup Window' : 'GY Tools 3D 启动加载窗口'"
  >
    <div class="top-bar" :class="{ 'top-bar--hidden': isExiting }">
      <div class="interact-hint">
        <span class="hint-icon" aria-hidden="true"></span>
        <span>{{
          language === 'en'
            ? 'Move pointer for 3D parallax · Drag to orbit freely'
            : '移动鼠标产生 3D 视差 · 按住拖拽可自由旋转视角'
        }}</span>
      </div>
    </div>

    <canvas
      id="particle-canvas"
      ref="canvasRef"
      aria-hidden="true"
      @mousedown="handleCanvasMouseDown"
      @mouseleave="handleCanvasMouseLeave"
      @touchstart.passive="handleCanvasTouchStart"
      @touchmove.passive="handleCanvasTouchMove"
      @touchend="handleCanvasTouchEnd"
      @touchcancel="handleCanvasTouchEnd"
    ></canvas>

    <div class="loader-overlay" :class="{ 'loader-overlay--exiting': isExiting }">
      <div class="enter-slot">
        <button
          ref="enterButtonRef"
          type="button"
          class="enter-btn"
          :class="{
            'enter-btn--visible': isReady && !isExiting,
            'enter-btn--busy': isEntering && !isExiting,
          }"
          :disabled="!isReady || isEntering || isExiting"
          :tabindex="isReady && !isExiting ? 0 : -1"
          :title="
            language === 'en'
              ? 'Click or press Enter / Space to launch'
              : '点击或按 Enter / Space 进入应用'
          "
          @click="enterApp"
        >
          <svg
            class="enter-btn__icon"
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M3.25 8H12.25M8.75 4.5L12.5 8L8.75 11.5"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span class="enter-btn__label">{{ enterButtonLabel }}</span>
        </button>
      </div>

      <div
        class="progress-track"
        role="progressbar"
        :aria-valuenow="loadingPercent"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div class="progress-fill" :style="{ width: `${loadingPercent}%` }"></div>
      </div>

      <div class="status-row">
        <span class="status-text">
          <span class="status-dot" aria-hidden="true"></span>
          <span id="status-label">{{ statusLabel }}</span>
        </span>
        <span id="status-percent">{{ loadingPercent }}%</span>
      </div>

      <div class="version-tag" :class="{ 'version-tag--visible': isVersionVisible && !isExiting }">
        {{ versionTag }}
      </div>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import type { AppLanguage } from '@/contracts/app_config';
import type {
  SplashAnimationCatalogPayload,
  SplashAnimationDescriptor,
  SplashAnimationSelectionMode,
  SplashStartupProgressPayload,
} from '@/contracts/splash';
import {
  advanceSplashStartupProgress,
  createSplashAnimationCatalog,
  createSplashStartupProgress,
  formatSplashVersionTag,
  getFallbackSplashStartupProgress,
  getSplashAnimationPhase,
  getDisplayedSplashPercent,
  getSplashCameraIntroProgress,
  getSplashFloatBlend,
  getSplashParticleReleaseThreshold,
  getSplashExitProgress,
  getSplashLoadingStatus,
  resolveSplashAnimation,
  shouldRevealSplashVersion,
  stepSplashAnimationProgress,
  SPLASH_SCATTER_END_PROGRESS,
  SPLASH_EXIT_FADE_DELAY_MS,
} from './animation';

type SplashTheme = 'light' | 'dark';
type RgbTuple = [number, number, number];

type VoxelColor = {
  r: number;
  g: number;
  b: number;
};

type VoxelParticle = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number;
  nz: number;
  color: VoxelColor;
  baseSize: number;
  alpha: number;
  delay: number;
  spring: number;
  friction: number;
  phase: number;
  warpSpeed: number;
  prevScreenX: number | null;
  prevScreenY: number | null;
};

type StarDust = {
  x: number;
  y: number;
  z: number;
  size: number;
  alpha: number;
  speed: number;
  phase: number;
};

type Point3D = {
  x: number;
  y: number;
  z: number;
};

type ThemePalette = {
  background: string;
  backgroundRgb: RgbTuple;
  exitClearFill: string;
  stops: [RgbTuple, RgbTuple, RgbTuple];
  dustRgb: RgbTuple;
  compositeMode: GlobalCompositeOperation;
  depthShadeStrength: number;
  depthCoolShift: number;
  sheenRgbBoost: number;
  glowMaxAlpha: number;
  ringMaxAlpha: number;
};

const TEXT_LOGO = 'GY Tools';
const VOXEL_LAYERS = 3;
const VOXEL_TOTAL_DEPTH = 30;

// Theme palettes aligned directly with desktop/src/windows/main/assets/theme.scss tokens
const THEME_PALETTES: Record<SplashTheme, ThemePalette> = {
  dark: {
    background: '#101923',
    backgroundRgb: [16, 25, 35],
    exitClearFill: 'rgba(16, 25, 35, 0.36)',
    stops: [
      [63, 143, 202],
      [102, 204, 255],
      [168, 228, 255],
    ],
    dustRgb: [220, 240, 255],
    compositeMode: 'lighter',
    depthShadeStrength: 0.48,
    depthCoolShift: 0.12,
    sheenRgbBoost: 125,
    glowMaxAlpha: 0.12,
    ringMaxAlpha: 0.24,
  },
  light: {
    background: '#f7fbff',
    backgroundRgb: [247, 251, 255],
    exitClearFill: 'rgba(247, 251, 255, 0.38)',
    stops: [
      [30, 98, 156],
      [79, 144, 225],
      [44, 176, 238],
    ],
    dustRgb: [79, 144, 225],
    compositeMode: 'source-over',
    depthShadeStrength: 0.34,
    depthCoolShift: 0.1,
    sheenRgbBoost: 112,
    glowMaxAlpha: 0.1,
    ringMaxAlpha: 0.22,
  },
};

const splashContainerRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const enterButtonRef = ref<HTMLButtonElement | null>(null);

const hasElectronBridge = Boolean(window.splashApi || window.ipcRenderer);
const theme = ref<SplashTheme>(resolveInitialTheme());
const language = ref<AppLanguage>(resolveInitialLanguage());
const versionTag = ref<string>(resolveInitialVersionTag());
const startupProgress = ref<SplashStartupProgressPayload>(
  createSplashStartupProgress('database-config')
);
const animationCatalog = ref<SplashAnimationCatalogPayload>(createSplashAnimationCatalog());
const activeAnimation = ref<SplashAnimationDescriptor>(
  resolveSplashAnimation(
    animationCatalog.value.animations,
    resolveInitialAnimationMode(),
    resolveInitialAnimationId()
  )
);
const loadingPercent = ref(0);
const isVersionVisible = ref(false);
const isReady = ref(false);
const isEntering = ref(false);
const isExiting = ref(false);
const isExitFading = ref(false);

const statusLabel = computed(() =>
  getSplashLoadingStatus(startupProgress.value, {
    language: language.value,
    displayedPercent: loadingPercent.value,
    isEntering: isEntering.value,
    isExiting: isExiting.value,
  })
);

const enterButtonLabel = computed(() => {
  if (language.value === 'en') {
    return isEntering.value && !isExiting.value ? 'Launching...' : 'Enter App';
  }
  return isEntering.value && !isExiting.value ? '正在进入...' : '进入应用';
});

let ctx: CanvasRenderingContext2D | null = null;
let animationFrameId = 0;
let resizeObserver: ResizeObserver | null = null;
let resizeDebounceTimer: number | undefined;
let exitFadeTimer: number | undefined;
let removeProgressListener: (() => void) | undefined;
let removeExitListener: (() => void) | undefined;
let removeAnimationListener: (() => void) | undefined;
let removeConfigListener: (() => void) | undefined;
let displayedPercentFloat = 0;
let animationProgress = 0;

let width = 0;
let height = 0;
let dpr = 1;
let fov = 560;

let particles: VoxelParticle[] = [];
let starDust: StarDust[] = [];
let orbitRingPoints: Point3D[] = [];

let animStartTime = 0;
let lastFrameTime = 0;
let exitStartTime = 0;
let exitNotified = false;

let sheenProgress = -0.5;
let nextSheenTime = 2.45;

// Virtual 3D camera state (rotX: pitch, rotY: yaw, rotZ: roll, camZ: distance offset)
const camera = {
  rotX: 0.44,
  rotY: -1.05,
  rotZ: -0.09,
  camZ: 440,
};

// Interactive 3D parallax, repulsion force field, and 360-degree orbit drag state
const interaction = {
  mouseX: 0,
  mouseY: 0,
  normX: 0,
  normY: 0,
  pointerActive: false,
  isDragging: false,
  lastDragX: 0,
  lastDragY: 0,
  dragRotX: 0,
  dragRotY: 0,
  velRotX: 0,
  velRotY: 0,
};

function resolveInitialTheme(): SplashTheme {
  const rawTheme = new URLSearchParams(window.location.search).get('theme');
  return rawTheme === 'dark' ? 'dark' : 'light';
}

function resolveInitialLanguage(): AppLanguage {
  const rawLang = new URLSearchParams(window.location.search).get('lang');
  return rawLang === 'en' ? 'en' : 'zh';
}

function resolveInitialVersionTag(): string {
  const rawVersion = new URLSearchParams(window.location.search).get('version');
  return formatSplashVersionTag(rawVersion);
}

function resolveInitialAnimationMode(): SplashAnimationSelectionMode {
  return new URLSearchParams(window.location.search).get('animationMode') === 'specific'
    ? 'specific'
    : 'random';
}

function resolveInitialAnimationId(): string | undefined {
  return new URLSearchParams(window.location.search).get('animationId') ?? undefined;
}

function syncDocumentThemeBackground(activeTheme: SplashTheme) {
  const bg = THEME_PALETTES[activeTheme].background;
  document.documentElement.style.backgroundColor = bg;
  document.body.style.backgroundColor = bg;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

// Compute horizontal gradient and Z-depth shaded voxel color
function getVoxelColor(nx: number, nz: number, themeKey: SplashTheme): VoxelColor {
  const palette = THEME_PALETTES[themeKey];
  const stops = palette.stops;
  const scaled = clamp(nx, 0, 1) * (stops.length - 1);
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  const c1 = stops[idx];
  const c2 = stops[Math.min(idx + 1, stops.length - 1)];

  const shade = 1 - nz * palette.depthShadeStrength;
  return {
    r: Math.round((c1[0] + (c2[0] - c1[0]) * frac) * shade),
    g: Math.round((c1[1] + (c2[1] - c1[1]) * frac) * shade),
    b: Math.min(
      255,
      Math.round((c1[2] + (c2[2] - c1[2]) * frac) * (shade + nz * palette.depthCoolShift))
    ),
  };
}

function parseAnimationColor(value: string | undefined, fallback: RgbTuple): RgbTuple {
  if (!value || !/^#[0-9a-f]{6}$/i.test(value)) return fallback;
  return [Number.parseInt(value.slice(1, 3), 16), Number.parseInt(value.slice(3, 5), 16), Number.parseInt(value.slice(5, 7), 16)];
}

function drawAnimationLogo(cx: number, cy: number, elapsedSec: number, exitElapsed: number) {
  if (!ctx) return;
  const animation = activeAnimation.value;
  const primary = parseAnimationColor(animation.primaryColor, THEME_PALETTES[theme.value].stops[1]);
  const alpha = isExiting.value ? Math.max(0, 1 - exitElapsed * 1.6) : 0.92;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, ${alpha})`;
  ctx.shadowColor = `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, ${alpha * 0.75})`;
  ctx.shadowBlur = 28;
  ctx.font = `600 ${Math.max(28, Math.min(68, width * 0.055))}px ${getComputedStyle(document.body).fontFamily}`;
  const reveal = clamp(animationProgress * 1.35, 0, 1);
  ctx.globalAlpha = reveal;
  ctx.fillText(animation.logo || 'GY Tools', cx, cy);
  ctx.shadowBlur = 0;
  ctx.font = `500 ${Math.max(11, Math.min(15, width * 0.012))}px ${getComputedStyle(document.body).fontFamily}`;
  ctx.fillStyle = `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, ${alpha * 0.68})`;
  ctx.fillText(animation.tagline || 'Preparing your workspace', cx, cy + 42);
  ctx.restore();
}

function renderDeclarativeAnimation(elapsedSec: number, cx: number, cy: number, exitElapsed: number) {
  if (!ctx) return;
  const animation = activeAnimation.value;
  const primary = parseAnimationColor(animation.primaryColor, THEME_PALETTES[theme.value].stops[1]);
  const secondary = parseAnimationColor(animation.secondaryColor, THEME_PALETTES[theme.value].stops[2]);
  const fade = isExiting.value ? Math.max(0, 1 - exitElapsed * 1.6) : 1;
  const progress = clamp(animationProgress, 0, 1);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (animation.effect === 'orbit') {
    const radius = Math.min(width, height) * (0.14 + progress * 0.18);
    for (let ring = 0; ring < 3; ring += 1) {
      const angle = elapsedSec * (0.28 + ring * 0.12) + ring * 1.25;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.strokeStyle = `rgba(${ring % 2 ? secondary[0] : primary[0]}, ${ring % 2 ? secondary[1] : primary[1]}, ${ring % 2 ? secondary[2] : primary[2]}, ${0.18 * fade})`;
      ctx.lineWidth = 1.2 + ring * 0.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, radius + ring * 22, radius * (0.34 + ring * 0.06), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius * 0.75);
    glow.addColorStop(0, `rgba(${secondary[0]}, ${secondary[1]}, ${secondary[2]}, ${0.8 * fade})`);
    glow.addColorStop(1, `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, 0)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.9, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const wave = Math.min(width, height) * 0.42;
    for (let layer = 0; layer < 4; layer += 1) {
      const y = cy - 55 + layer * 34;
      const amplitude = 22 + layer * 7;
      ctx.beginPath();
      ctx.moveTo(-20, y);
      for (let x = -20; x <= width + 20; x += 24) {
        const t = x / Math.max(1, width);
        const offset = Math.sin(elapsedSec * (0.7 + layer * 0.12) + t * 7 + layer) * amplitude;
        ctx.lineTo(x, y + offset * (0.35 + progress * 0.65));
      }
      ctx.lineTo(width + 20, y + wave);
      ctx.lineTo(-20, y + wave);
      ctx.closePath();
      const gradient = ctx.createLinearGradient(0, y - amplitude, width, y + amplitude);
      gradient.addColorStop(0, `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, ${0.025 * fade})`);
      gradient.addColorStop(0.5, `rgba(${secondary[0]}, ${secondary[1]}, ${secondary[2]}, ${0.12 * fade})`);
      gradient.addColorStop(1, `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, 0)`);
      ctx.fillStyle = gradient;
      ctx.fill();
    }
  }
  ctx.restore();
  drawAnimationLogo(cx, cy, elapsedSec, exitElapsed);
}

// Sequential Yaw (Y) -> Pitch (X) -> Roll (Z) 3D rotation
function rotate3D(x: number, y: number, z: number, rx: number, ry: number, rz: number): Point3D {
  const cosY = Math.cos(ry);
  const sinY = Math.sin(ry);
  const x1 = x * cosY - z * sinY;
  const z1 = x * sinY + z * cosY;

  const cosX = Math.cos(rx);
  const sinX = Math.sin(rx);
  const y2 = y * cosX - z1 * sinX;
  const z2 = y * sinX + z1 * cosX;

  const cosZ = Math.cos(rz);
  const sinZ = Math.sin(rz);
  const x3 = x1 * cosZ - y2 * sinZ;
  const y3 = x1 * sinZ + y2 * cosZ;

  return { x: x3, y: y3, z: z2 };
}

// Sample offscreen wordmark and extrude volumetric 3D voxel scene
function build3DScene(preserveState = false) {
  const offCanvas = document.createElement('canvas');
  const offCtx = offCanvas.getContext('2d');
  if (!offCtx) return;

  offCanvas.width = Math.max(1, Math.floor(width));
  offCanvas.height = Math.max(1, Math.floor(height));

  // Scale font size dynamically across viewport dimensions while keeping 175px cap at desktop sizes
  const fontSize = Math.round(Math.min(width * 0.16, height * 0.38, 175));
  offCtx.clearRect(0, 0, offCanvas.width, offCanvas.height);
  offCtx.fillStyle = '#ffffff';
  offCtx.font = `800 ${fontSize}px 'Geist Variable', 'Inter', 'SF Pro Display', 'Segoe UI', system-ui, -apple-system, sans-serif`;
  offCtx.textAlign = 'center';
  offCtx.textBaseline = 'middle';
  offCtx.fillText(TEXT_LOGO, width / 2, height / 2);

  const imgData = offCtx.getImageData(0, 0, offCanvas.width, offCanvas.height).data;
  const step = Math.max(4, Math.round(fontSize / 27));
  const basePoints: Array<{ x: number; y: number }> = [];
  let minX = Infinity;
  let maxX = -Infinity;

  for (let y = 0; y < offCanvas.height; y += step) {
    for (let x = 0; x < offCanvas.width; x += step) {
      if (imgData[(y * offCanvas.width + x) * 4 + 3] > 128) {
        const cx = x - width / 2;
        const cy = y - height / 2;
        basePoints.push({ x: cx, y: cy });
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
      }
    }
  }

  const spanX = Math.max(1, maxX - minX);
  const snapToFormed = preserveState && animationProgress >= 1;
  const reuseMidFlight =
    preserveState &&
    !snapToFormed &&
    animationProgress >= SPLASH_SCATTER_END_PROGRESS &&
    particles.length > 0;

  const previousParticles = particles;
  const nextParticles: VoxelParticle[] = [];

  for (let i = 0; i < basePoints.length; i += 1) {
    const bp = basePoints[i];
    const nx = (bp.x - minX) / spanX;

    for (let l = 0; l < VOXEL_LAYERS; l += 1) {
      const nz = VOXEL_LAYERS <= 1 ? 0 : l / (VOXEL_LAYERS - 1);
      const tz = (nz - 0.5) * VOXEL_TOTAL_DEPTH;

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const radius = 140 + Math.random() * Math.max(width, height) * 0.72;
      const sx = radius * Math.sin(phi) * Math.cos(theta) * 1.25;
      const sy = radius * Math.sin(phi) * Math.sin(theta) * 0.85;
      const sz = (Math.random() - 0.5) * 950 - 120;

      const prev = reuseMidFlight
        ? previousParticles[nextParticles.length % previousParticles.length]
        : undefined;

      const color = getVoxelColor(nx, nz, theme.value);
      const baseSize = (nz === 0 ? 1.85 : 1.45) * (width > 960 ? 1.2 : 1.0) + Math.random() * 0.45;

      nextParticles.push({
        x: snapToFormed ? bp.x : (prev?.x ?? sx),
        y: snapToFormed ? bp.y : (prev?.y ?? sy),
        z: snapToFormed ? tz : (prev?.z ?? sz),
        vx: prev?.vx ?? 0,
        vy: prev?.vy ?? 0,
        vz: prev?.vz ?? 0,
        tx: bp.x,
        ty: bp.y,
        tz,
        nx,
        nz,
        color,
        baseSize,
        alpha: snapToFormed ? 1 : (prev?.alpha ?? 0),
        delay: getSplashParticleReleaseThreshold(nx, nz, Math.random()),
        spring: 0.052 + Math.random() * 0.025,
        friction: 0.81 + Math.random() * 0.05,
        phase: Math.random() * Math.PI * 2,
        warpSpeed: 18 + Math.random() * 28,
        prevScreenX: null,
        prevScreenY: null,
      });
    }
  }

  particles = nextParticles;

  const dustCount = width > 960 ? 110 : 75;
  starDust = Array.from({ length: dustCount }, () => {
    const r = 180 + Math.random() * 380;
    const a = Math.random() * Math.PI * 2;
    const b = (Math.random() - 0.5) * Math.PI;
    return {
      x: Math.cos(a) * Math.cos(b) * r,
      y: Math.sin(b) * r * 0.72,
      z: Math.sin(a) * Math.cos(b) * r,
      size: Math.random() * 1.4 + 0.5,
      alpha: Math.random() * 0.35 + 0.08,
      speed: (Math.random() - 0.5) * 0.004,
      phase: Math.random() * Math.PI * 2,
    };
  });

  const ringSegments = 96;
  const ringRadiusX = Math.min(width, height) * 0.56;
  const ringRadiusZ = ringRadiusX * 0.78;
  orbitRingPoints = Array.from({ length: ringSegments }, (_, idx) => {
    const angle = (idx / ringSegments) * Math.PI * 2;
    return {
      x: Math.cos(angle) * ringRadiusX,
      y: 0,
      z: Math.sin(angle) * ringRadiusZ,
    };
  });
}

function updateParticleColors() {
  for (let i = 0; i < particles.length; i += 1) {
    particles[i].color = getVoxelColor(particles[i].nx, particles[i].nz, theme.value);
  }
}

function resizeCanvas(preserveState = true) {
  const container = splashContainerRef.value;
  const canvas = canvasRef.value;
  if (!container || !canvas || !ctx) return;

  const rect = container.getBoundingClientRect();
  const nextWidth = Math.max(1, Math.floor(rect.width));
  const nextHeight = Math.max(1, Math.floor(rect.height));
  const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

  // Skip redundant observer triggers when dimensions have not changed
  if (
    preserveState &&
    particles.length > 0 &&
    nextWidth === width &&
    nextHeight === height &&
    nextDpr === dpr
  ) {
    return;
  }

  width = nextWidth;
  height = nextHeight;
  dpr = nextDpr;
  fov = Math.max(460, Math.min(width, height) * 1.25);

  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  build3DScene(preserveState);
}

function draw3DOrbitRing(elapsedSec: number, cx: number, cy: number, exitElapsed: number) {
  if (!ctx || orbitRingPoints.length === 0) return;

  const palette = THEME_PALETTES[theme.value];
  const ringAlphaBase = isExiting.value
    ? Math.max(0, palette.ringMaxAlpha * (1 - exitElapsed * 1.8))
    : Math.min(palette.ringMaxAlpha, elapsedSec * 0.12);
  if (ringAlphaBase <= 0.005) return;

  const ringColor = getVoxelColor(0.35, 0, theme.value);
  const spin = elapsedSec * 0.22;
  const tiltX = 0.34;
  const tiltZ = -0.22;

  ctx.save();
  ctx.globalCompositeOperation = palette.compositeMode;
  ctx.strokeStyle = `rgba(${ringColor.r}, ${ringColor.g}, ${ringColor.b}, ${ringAlphaBase})`;
  ctx.lineWidth = 1;
  ctx.beginPath();

  let started = false;
  for (let i = 0; i <= orbitRingPoints.length; i += 1) {
    const pt = orbitRingPoints[i % orbitRingPoints.length];
    const local = rotate3D(pt.x, pt.y, pt.z, tiltX, spin, tiltZ);
    const world = rotate3D(local.x, local.y, local.z, camera.rotX, camera.rotY, camera.rotZ);
    const depth = fov + world.z + camera.camZ;
    if (depth <= 20) {
      started = false;
      continue;
    }
    const scale = fov / depth;
    const sx = cx + world.x * scale;
    const sy = cy + world.y * scale;
    if (!started) {
      ctx.moveTo(sx, sy);
      started = true;
    } else {
      ctx.lineTo(sx, sy);
    }
  }

  ctx.stroke();
  ctx.restore();
}

function syncTimelineState(elapsedMs: number, dt: number) {
  if (!isVersionVisible.value && shouldRevealSplashVersion(animationProgress, elapsedMs)) {
    isVersionVisible.value = true;
  }

  if (isExiting.value) {
    displayedPercentFloat = 100;
    if (loadingPercent.value !== 100) {
      loadingPercent.value = 100;
    }
    return;
  }

  if (!hasElectronBridge) {
    startupProgress.value = getFallbackSplashStartupProgress(elapsedMs);
  }

  animationProgress = stepSplashAnimationProgress(animationProgress, startupProgress.value, dt);
  displayedPercentFloat = getDisplayedSplashPercent(animationProgress, startupProgress.value);
  const nextPercent = Math.round(displayedPercentFloat);
  if (nextPercent !== loadingPercent.value) {
    loadingPercent.value = nextPercent;
  }

  if (
    !isReady.value &&
    startupProgress.value.ready &&
    loadingPercent.value >= 100 &&
    getSplashAnimationPhase(animationProgress, startupProgress.value.ready) === 'ready'
  ) {
    isReady.value = true;
    void nextTick(() => {
      enterButtonRef.value?.focus({ preventScroll: true });
    });
  }
}

function notifyExitIfReady(exitElapsedMs: number): boolean {
  if (!isExiting.value || getSplashExitProgress(exitElapsedMs) < 1 || exitNotified) return false;
  exitNotified = true;
  if (window.splashApi) {
    window.splashApi.notifyExitFinished();
  } else {
    window.ipcRenderer?.send('splash-exit-finished');
  }
  return true;
}

function render(now: number) {
  if (!ctx) return;

  if (!animStartTime) animStartTime = now;
  const dt = Math.min((now - (lastFrameTime || now)) / 16.667, 2.2);
  lastFrameTime = now;

  const elapsedMs = now - animStartTime;
  const elapsedSec = elapsedMs / 1000;
  const exitElapsedMs = isExiting.value ? now - exitStartTime : 0;
  const exitElapsed = exitElapsedMs / 1000;
  const palette = THEME_PALETTES[theme.value];
  const cx = width / 2;
  const cy = height * 0.45;

  // 1) Clear background (use semi-transparent fill during warp exit to produce motion-blur trails)
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = isExiting.value ? palette.exitClearFill : palette.background;
  ctx.fillRect(0, 0, width, height);

  // Radial ambient center glow
  const centerCol = getVoxelColor(0.5, 0, theme.value);
  const glowAlpha = isExiting.value
    ? Math.max(0, palette.glowMaxAlpha * (1 - exitElapsed * 1.4))
    : Math.min(palette.glowMaxAlpha, elapsedSec * 0.06);
  const bgGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(width, height) * 0.56);
  bgGrad.addColorStop(0, `rgba(${centerCol.r}, ${centerCol.g}, ${centerCol.b}, ${glowAlpha})`);
  bgGrad.addColorStop(
    1,
    `rgba(${palette.backgroundRgb[0]}, ${palette.backgroundRgb[1]}, ${palette.backgroundRgb[2]}, 0)`
  );
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  if (activeAnimation.value.effect !== 'voxel') {
    renderDeclarativeAnimation(elapsedSec, cx, cy, exitElapsed);
    syncTimelineState(elapsedMs, dt);
    if (notifyExitIfReady(exitElapsedMs)) return;
    animationFrameId = window.requestAnimationFrame(render);
    return;
  }

  // 2) Update virtual 3D camera choreography, inertia decay, breathing, and mouse parallax
  const introT = getSplashCameraIntroProgress(animationProgress);
  const introRotX = 0.44 * (1 - introT);
  const introRotY = -1.05 * (1 - introT);
  const introRotZ = -0.09 * (1 - introT);
  const introCamZ = 440 * (1 - introT);

  if (!interaction.isDragging) {
    interaction.dragRotY += interaction.velRotY * dt;
    interaction.dragRotX += interaction.velRotX * dt;
    interaction.velRotY *= 0.92 ** dt;
    interaction.velRotX *= 0.92 ** dt;
    interaction.dragRotX = clamp(interaction.dragRotX, -1.25, 1.25);
  }

  const floatBlend = getSplashFloatBlend(animationProgress);
  const breathX = Math.sin(elapsedSec * 1.1) * 0.045 * floatBlend;
  const breathY = Math.cos(elapsedSec * 0.85) * 0.065 * floatBlend;
  const parallaxY = (interaction.pointerActive ? interaction.normX * 0.34 : 0) * floatBlend;
  const parallaxX = (interaction.pointerActive ? -interaction.normY * 0.24 : 0) * floatBlend;

  const targetRotX = introRotX + interaction.dragRotX + breathX + parallaxX;
  const targetRotY = introRotY + interaction.dragRotY + breathY + parallaxY;
  const targetRotZ = introRotZ;

  const camLerp = 0.11 * dt;
  camera.rotX += (targetRotX - camera.rotX) * camLerp;
  camera.rotY += (targetRotY - camera.rotY) * camLerp;
  camera.rotZ += (targetRotZ - camera.rotZ) * camLerp;
  camera.camZ += (introCamZ - camera.camZ) * camLerp;

  // 3) Draw tilted spinning 3D hairline orbit ring
  draw3DOrbitRing(elapsedSec, cx, cy, exitElapsed);

  // 4) Draw 3D orbiting star dust
  ctx.globalCompositeOperation = palette.compositeMode;
  const [dustR, dustG, dustB] = palette.dustRgb;
  for (let i = 0; i < starDust.length; i += 1) {
    const s = starDust[i];
    const cosS = Math.cos(s.speed * dt);
    const sinS = Math.sin(s.speed * dt);
    const nx = s.x * cosS - s.z * sinS;
    const nz = s.x * sinS + s.z * cosS;
    s.x = nx;
    s.z = nz;

    const rot = rotate3D(s.x, s.y, s.z, camera.rotX * 0.65, camera.rotY * 0.65, camera.rotZ);
    const depth = fov + rot.z + camera.camZ;
    if (depth <= 20) continue;

    const scale = fov / depth;
    const sx = cx + rot.x * scale;
    const sy = cy + rot.y * scale;
    const twinkle = 0.6 + 0.4 * Math.sin(elapsedSec * 2.1 + s.phase);
    const alpha =
      s.alpha *
      twinkle *
      clamp(scale * 0.9, 0.1, 1) *
      (isExiting.value ? Math.max(0, 1 - exitElapsed * 1.5) : 1);

    ctx.fillStyle = `rgba(${dustR}, ${dustG}, ${dustB}, ${alpha})`;
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(0.4, s.size * scale), 0, Math.PI * 2);
    ctx.fill();
  }

  // 5) Advance periodic 3D specular sheen sweep
  if (!isExiting.value && elapsedSec >= nextSheenTime) {
    sheenProgress = -0.35;
    nextSheenTime = elapsedSec + 4.2;
  }
  if (sheenProgress < 1.45) {
    sheenProgress += 0.024 * dt;
  }

  // 6) Update 3D physics of volumetric text particles and project to screen space
  const renderList: Array<{
    p: VoxelParticle;
    sx: number;
    sy: number;
    depth: number;
    scale: number;
  }> = [];
  const hoverYOffset = Math.sin(elapsedSec * 1.8) * 4.5 * floatBlend;

  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];

    if (isExiting.value) {
      // Phase 4: Hyperspace warp dissolution flying toward the camera
      p.z -= p.warpSpeed * dt * (1 + exitElapsed * 2.8);
      p.x *= 1 + 0.014 * dt;
      p.y *= 1 + 0.014 * dt;
      p.alpha = Math.max(0, 1 - exitElapsed * 1.45);
    } else if (animationProgress <= p.delay) {
      // Keep each voxel in the scatter field until its startup progress threshold is reached.
      const emergeT = clamp(animationProgress / Math.max(0.12, p.delay), 0, 1);
      p.alpha = emergeT * 0.65;
      const swirl = 0.006 * dt;
      const cosA = Math.cos(swirl);
      const sinA = Math.sin(swirl);
      const rx = p.x * cosA - p.z * sinA;
      const rz = p.x * sinA + p.z * cosA;
      p.x = rx;
      p.z = rz;
    } else {
      // Phases 2 & 3: 3D spiral spring convergence and hovering shimmer
      const dx = p.tx - p.x;
      const dy = p.ty + hoverYOffset - p.y;
      const dz = p.tz - p.z;
      const distSq = dx * dx + dy * dy + dz * dz;

      p.vx += dx * p.spring * dt;
      p.vy += dy * p.spring * dt;
      p.vz += dz * p.spring * dt;

      if (distSq > 80) {
        const dist = Math.sqrt(distSq);
        const swirl = Math.min(0.6, dist * 0.004);
        p.vx += (-dz / dist) * swirl * dt;
        p.vz += (dx / dist) * swirl * dt;
      }

      p.vx *= p.friction ** dt;
      p.vy *= p.friction ** dt;
      p.vz *= p.friction ** dt;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const shimmer = 0.88 + 0.12 * Math.sin(elapsedSec * 3.0 + p.phase);
      p.alpha += (shimmer - p.alpha) * 0.14 * dt;
    }

    if (p.alpha <= 0.01) continue;

    const rot = rotate3D(p.x, p.y, p.z, camera.rotX, camera.rotY, camera.rotZ);
    const depth = fov + rot.z + camera.camZ;
    if (depth <= 18) continue;

    const scale = fov / depth;
    const sx = cx + rot.x * scale;
    const sy = cy + rot.y * scale;

    // Phase 3 mouse 3D repulsion force field (active when not dragging)
    if (
      !isExiting.value &&
      !interaction.isDragging &&
      interaction.pointerActive &&
      animationProgress > 0.56
    ) {
      const mdx = sx - interaction.mouseX;
      const mdy = sy - interaction.mouseY;
      const mDistSq = mdx * mdx + mdy * mdy;
      const repelR = 76;
      if (mDistSq < repelR * repelR && mDistSq > 0.1) {
        const mDist = Math.sqrt(mDistSq);
        const push = ((repelR - mDist) / repelR) * 3.4;
        p.vx += (mdx / mDist) * push * dt;
        p.vy += (mdy / mDist) * push * dt;
        p.vz -= push * 0.85 * dt;
      }
    }

    renderList.push({ p, sx, sy, depth, scale });
  }

  // 7) Painter's Algorithm back-to-front Z-depth sort for accurate 3D occlusion
  renderList.sort((a, b) => b.depth - a.depth);

  for (let i = 0; i < renderList.length; i += 1) {
    const item = renderList[i];
    const p = item.p;
    const depthAlpha = clamp(item.scale * 0.95, 0.18, 1.15);

    let sheenBoost = 0;
    if (!isExiting.value && sheenProgress > -0.35 && sheenProgress < 1.45) {
      const wavePos = p.nx + p.nz * 0.18;
      const distToSheen = Math.abs(wavePos - sheenProgress);
      if (distToSheen < 0.15) {
        sheenBoost = 1 - distToSheen / 0.15;
      }
    }

    const boost = sheenBoost * palette.sheenRgbBoost;
    const r = Math.min(255, Math.round(p.color.r + boost));
    const g = Math.min(255, Math.round(p.color.g + boost));
    const b = Math.min(255, Math.round(p.color.b + boost));
    const drawAlpha = clamp(p.alpha * depthAlpha + sheenBoost * 0.45, 0, 1);
    const drawSize = Math.max(0.5, (p.baseSize + sheenBoost * 1.1) * item.scale);

    if (isExiting.value && p.prevScreenX !== null && p.prevScreenY !== null) {
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${drawAlpha * 0.85})`;
      ctx.lineWidth = Math.max(0.8, drawSize * 0.95);
      ctx.beginPath();
      ctx.moveTo(p.prevScreenX, p.prevScreenY);
      ctx.lineTo(item.sx, item.sy);
      ctx.stroke();
    } else {
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${drawAlpha})`;
      ctx.beginPath();
      ctx.arc(item.sx, item.sy, drawSize, 0, Math.PI * 2);
      ctx.fill();
    }

    p.prevScreenX = item.sx;
    p.prevScreenY = item.sy;
  }

  // 8) Sync real startup progress bar, status label, version reveal, and exit completion
  syncTimelineState(elapsedMs, dt);

  if (notifyExitIfReady(exitElapsedMs)) return;

  animationFrameId = window.requestAnimationFrame(render);
}

function updatePointerCoords(clientX: number, clientY: number) {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  interaction.mouseX = clientX - rect.left;
  interaction.mouseY = clientY - rect.top;
  interaction.normX = clamp((interaction.mouseX / rect.width) * 2 - 1, -1, 1);
  interaction.normY = clamp((interaction.mouseY / rect.height) * 2 - 1, -1, 1);
  interaction.pointerActive = true;
}

function handleCanvasMouseDown(event: MouseEvent) {
  if (event.button !== 0 || isExiting.value) return;
  interaction.isDragging = true;
  interaction.lastDragX = event.clientX;
  interaction.lastDragY = event.clientY;
  interaction.velRotX = 0;
  interaction.velRotY = 0;
  updatePointerCoords(event.clientX, event.clientY);
}

function handleWindowMouseMove(event: MouseEvent) {
  if (isExiting.value) return;
  if (interaction.isDragging) {
    const dx = event.clientX - interaction.lastDragX;
    const dy = event.clientY - interaction.lastDragY;
    interaction.lastDragX = event.clientX;
    interaction.lastDragY = event.clientY;

    interaction.velRotY = dx * 0.0075;
    interaction.velRotX = -dy * 0.0075;
    interaction.dragRotY += interaction.velRotY;
    interaction.dragRotX = clamp(interaction.dragRotX + interaction.velRotX, -1.25, 1.25);
  }
  updatePointerCoords(event.clientX, event.clientY);
}

function handleWindowMouseUp() {
  interaction.isDragging = false;
}

function handleCanvasMouseLeave() {
  if (!interaction.isDragging) {
    interaction.pointerActive = false;
  }
}

function handleCanvasTouchStart(event: TouchEvent) {
  if (isExiting.value) return;
  if (event.touches.length === 1) {
    interaction.isDragging = true;
    interaction.lastDragX = event.touches[0].clientX;
    interaction.lastDragY = event.touches[0].clientY;
    interaction.velRotX = 0;
    interaction.velRotY = 0;
    updatePointerCoords(event.touches[0].clientX, event.touches[0].clientY);
  }
}

function handleCanvasTouchMove(event: TouchEvent) {
  if (isExiting.value) return;
  if (event.touches.length === 1 && interaction.isDragging) {
    const dx = event.touches[0].clientX - interaction.lastDragX;
    const dy = event.touches[0].clientY - interaction.lastDragY;
    interaction.lastDragX = event.touches[0].clientX;
    interaction.lastDragY = event.touches[0].clientY;
    interaction.velRotY = dx * 0.008;
    interaction.velRotX = -dy * 0.008;
    interaction.dragRotY += interaction.velRotY;
    interaction.dragRotX = clamp(interaction.dragRotX + interaction.velRotX, -1.25, 1.25);
    updatePointerCoords(event.touches[0].clientX, event.touches[0].clientY);
  }
}

function handleCanvasTouchEnd() {
  interaction.isDragging = false;
  interaction.pointerActive = false;
}

function handleWindowResize() {
  window.clearTimeout(resizeDebounceTimer);
  resizeDebounceTimer = window.setTimeout(() => resizeCanvas(true), 80);
}

function handleWindowKeyDown(event: KeyboardEvent) {
  if (!isReady.value || isEntering.value || isExiting.value) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    enterApp();
  }
}

function applyTheme(nextTheme: unknown) {
  if ((nextTheme !== 'light' && nextTheme !== 'dark') || isExiting.value) return;
  if (theme.value === nextTheme) return;
  theme.value = nextTheme;
  syncDocumentThemeBackground(nextTheme);
  updateParticleColors();
}

function applyLanguage(nextLanguage: unknown) {
  if ((nextLanguage !== 'zh' && nextLanguage !== 'en') || isExiting.value) return;
  language.value = nextLanguage;
}

function applyStartupProgress(payload?: SplashStartupProgressPayload | null) {
  if (!payload) return;
  startupProgress.value = advanceSplashStartupProgress(startupProgress.value, payload);
}

function applyAnimationCatalog(payload?: SplashAnimationCatalogPayload | null) {
  if (!payload?.animations?.length) return;
  animationCatalog.value = payload;
  activeAnimation.value = resolveSplashAnimation(
    payload.animations,
    payload.mode,
    payload.animationId
  );
  if (activeAnimation.value.effect !== 'voxel') {
    particles = [];
  } else if (!particles.length && width > 0) {
    build3DScene(true);
  }
}

function enterApp() {
  if (!isReady.value || isEntering.value || isExiting.value) return;
  isEntering.value = true;
  if (window.splashApi) {
    window.splashApi.enterApp();
  } else if (window.ipcRenderer) {
    window.ipcRenderer.send('splash-enter-app');
  } else {
    startExit();
  }
}

function startExit() {
  if (isExiting.value) return;
  isExiting.value = true;
  isEntering.value = true;
  interaction.isDragging = false;
  exitStartTime = performance.now();
  exitNotified = false;

  window.clearTimeout(exitFadeTimer);
  exitFadeTimer = window.setTimeout(() => {
    if (isExiting.value) {
      isExitFading.value = true;
    }
  }, SPLASH_EXIT_FADE_DELAY_MS);
}

onMounted(() => {
  syncDocumentThemeBackground(theme.value);

  const canvas = canvasRef.value;
  const container = splashContainerRef.value;
  if (!canvas || !container) return;

  ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  resizeCanvas(false);
  animStartTime = performance.now();
  animationFrameId = window.requestAnimationFrame(render);

  resizeObserver = new ResizeObserver(() => {
    window.clearTimeout(resizeDebounceTimer);
    resizeDebounceTimer = window.setTimeout(() => resizeCanvas(true), 60);
  });
  resizeObserver.observe(container);

  window.addEventListener('mousemove', handleWindowMouseMove);
  window.addEventListener('mouseup', handleWindowMouseUp);
  window.addEventListener('resize', handleWindowResize);
  window.addEventListener('keydown', handleWindowKeyDown);

  if (window.splashApi) {
    removeProgressListener = window.splashApi.onProgress(applyStartupProgress);
    void window.splashApi
      .getProgress()
      .then(applyStartupProgress)
      .catch((): undefined => undefined);
    removeExitListener = window.splashApi.onStartExit(startExit);
    removeAnimationListener = window.splashApi.onAnimationCatalog(applyAnimationCatalog);
    void window.splashApi
      .getAnimationCatalog()
      .then(applyAnimationCatalog)
      .catch((): undefined => undefined);
  } else {
    removeExitListener = window.ipcRenderer?.on('splash-start-exit', startExit);
  }

  removeConfigListener = window.ipcRenderer?.on(
    'app-config:changed',
    (config: { appearance?: { theme?: unknown; language?: unknown } }) => {
      applyTheme(config?.appearance?.theme);
      applyLanguage(config?.appearance?.language);
    }
  );
});

onBeforeUnmount(() => {
  window.cancelAnimationFrame(animationFrameId);
  window.clearTimeout(resizeDebounceTimer);
  window.clearTimeout(exitFadeTimer);
  resizeObserver?.disconnect();
  window.removeEventListener('mousemove', handleWindowMouseMove);
  window.removeEventListener('mouseup', handleWindowMouseUp);
  window.removeEventListener('resize', handleWindowResize);
  window.removeEventListener('keydown', handleWindowKeyDown);
  removeProgressListener?.();
  removeExitListener?.();
  removeAnimationListener?.();
  removeConfigListener?.();
});
</script>

<style>
html,
body,
#splash-app {
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
}
</style>

<style scoped>
.splash-window {
  --font-sans: var(
    --app-font-sans,
    'Geist Variable',
    'Inter',
    'SF Pro Display',
    'Segoe UI',
    system-ui,
    -apple-system,
    sans-serif
  );
  --font-mono: var(
    --app-font-mono,
    'Geist Mono Variable',
    'JetBrains Mono',
    'Cascadia Mono',
    Consolas,
    monospace
  );
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  font-family: var(--font-sans);
  background: radial-gradient(ellipse at 50% 42%, var(--bg-splash-center) 0%, var(--bg-splash) 74%);
  color: var(--text-primary);
  transition:
    opacity 0.65s cubic-bezier(0.4, 0, 0.2, 1),
    transform 0.65s cubic-bezier(0.4, 0, 0.2, 1);
}

.splash-window--dark {
  --bg-splash: #101923;
  --bg-splash-center: #182736;
  --top-highlight: rgba(220, 240, 255, 0.2);
  --accent-primary: #66ccff;
  --accent-secondary: #8ad9ff;
  --accent-glow: rgba(102, 204, 255, 0.36);
  --accent-glow-strong: rgba(102, 204, 255, 0.56);
  --text-primary: rgba(220, 240, 255, 0.94);
  --text-muted: rgba(220, 240, 255, 0.62);
  --text-hint: rgba(220, 240, 255, 0.38);
  --text-version: rgba(220, 240, 255, 0.36);
  --track-bg: rgba(220, 240, 255, 0.1);
  --btn-bg: rgba(102, 204, 255, 0.16);
  --btn-hover-bg: rgba(102, 204, 255, 0.26);
  --btn-border: rgba(102, 204, 255, 0.44);
  --btn-hover-border: rgba(138, 217, 255, 0.72);
  --btn-text: #eaf7ff;
  --btn-shadow: 0 8px 24px -4px rgba(102, 204, 255, 0.28);
  --btn-hover-shadow: 0 10px 30px -4px rgba(102, 204, 255, 0.42);
}

.splash-window--light {
  --bg-splash: #f7fbff;
  --bg-splash-center: #ffffff;
  --top-highlight: rgba(92, 157, 237, 0.22);
  --accent-primary: #4f90e1;
  --accent-secondary: #66ccff;
  --accent-glow: rgba(92, 157, 237, 0.24);
  --accent-glow-strong: rgba(92, 157, 237, 0.44);
  --text-primary: rgba(30, 70, 90, 0.92);
  --text-muted: rgba(30, 70, 90, 0.65);
  --text-hint: rgba(30, 70, 90, 0.48);
  --text-version: rgba(30, 70, 90, 0.44);
  --track-bg: rgba(30, 70, 90, 0.1);
  --btn-bg: rgba(102, 204, 255, 0.24);
  --btn-hover-bg: rgba(102, 204, 255, 0.38);
  --btn-border: rgba(92, 157, 237, 0.42);
  --btn-hover-border: rgba(79, 144, 225, 0.68);
  --btn-text: #1e465a;
  --btn-shadow: 0 8px 22px -4px rgba(92, 157, 237, 0.2);
  --btn-hover-shadow: 0 10px 28px -4px rgba(92, 157, 237, 0.32);
}

.splash-window::before {
  content: '';
  position: absolute;
  top: 0;
  left: 10%;
  right: 10%;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--top-highlight), transparent);
  z-index: 4;
  pointer-events: none;
}

.splash-window--exiting {
  transform: scale(1.04);
  pointer-events: none;
}

.splash-window--exiting.splash-window--standalone {
  opacity: 0;
}

#particle-canvas {
  display: block;
  width: 100%;
  height: 100%;
  position: relative;
  z-index: 1;
  cursor: grab;
  -webkit-app-region: no-drag;
}

#particle-canvas:active {
  cursor: grabbing;
}

.top-bar {
  position: absolute;
  top: 16px;
  left: 20px;
  right: 20px;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  pointer-events: none;
  transition:
    opacity 0.28s ease,
    transform 0.28s ease;
}

.top-bar--hidden {
  opacity: 0;
  transform: translateY(-4px);
}

.interact-hint {
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--text-hint);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.hint-icon {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-primary);
  opacity: 0.78;
  box-shadow: 0 0 8px var(--accent-primary);
}

.loader-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: clamp(20px, 3.6vh, 32px);
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 11px;
  pointer-events: none;
  padding: 0 32px;
  transition:
    opacity 0.32s ease,
    transform 0.32s ease;
}

.loader-overlay--exiting {
  opacity: 0;
  transform: translateY(6px);
}

.enter-slot {
  min-height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}

.enter-btn {
  appearance: none;
  height: 36px;
  padding: 0 20px;
  border-radius: 999px;
  border: 1px solid var(--btn-border);
  background: var(--btn-bg);
  backdrop-filter: var(--ui-acrylic-filter);
  -webkit-backdrop-filter: var(--ui-acrylic-filter);
  color: var(--btn-text);
  box-shadow: var(--btn-shadow);
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.03em;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  opacity: 0;
  transform: translateY(8px) scale(0.97);
  pointer-events: none;
  -webkit-app-region: no-drag;
  transition:
    opacity 0.36s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.36s cubic-bezier(0.22, 1, 0.36, 1),
    background-color 0.2s ease,
    border-color 0.2s ease,
    box-shadow 0.2s ease;
}

.enter-btn--visible {
  opacity: 1;
  transform: translateY(0) scale(1);
  pointer-events: auto;
}

.enter-btn--visible:hover:not(:disabled) {
  background: var(--btn-hover-bg);
  border-color: var(--btn-hover-border);
  box-shadow: var(--btn-hover-shadow);
}

.enter-btn--visible:hover:not(:disabled) .enter-btn__icon {
  transform: translateX(2px);
}

.enter-btn--visible:active:not(:disabled) {
  transform: scale(0.97);
}

.enter-btn:focus-visible {
  outline: 2px solid var(--accent-primary);
  outline-offset: 3px;
}

.enter-btn--busy {
  cursor: wait;
  opacity: 0.78;
}

.enter-btn__icon {
  flex-shrink: 0;
  transition: transform 0.2s ease;
}

.progress-track {
  width: min(340px, 78%);
  height: 2px;
  background: var(--track-bg);
  border-radius: 999px;
  overflow: hidden;
  position: relative;
}

.progress-fill {
  width: 0%;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--accent-primary), var(--accent-secondary));
  box-shadow: 0 0 14px var(--accent-glow-strong);
  transition: width 0.22s ease-out;
}

.status-row {
  width: min(340px, 78%);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.06em;
  color: var(--text-muted);
}

.status-text {
  min-width: 0;
  flex: 1;
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

#status-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

#status-percent {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.status-dot {
  flex-shrink: 0;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent-primary);
  box-shadow: 0 0 8px var(--accent-primary);
  animation: pulseDot 1.4s ease-in-out infinite;
}

@keyframes pulseDot {
  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.85);
  }
  50% {
    opacity: 1;
    transform: scale(1.2);
  }
}

.version-tag {
  margin-top: 1px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.1em;
  color: var(--text-version);
  opacity: 0;
  transform: translateY(5px);
  transition:
    opacity 0.65s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.65s cubic-bezier(0.22, 1, 0.36, 1);
}

.version-tag--visible {
  opacity: 1;
  transform: translateY(0);
}

@media (max-width: 820px) {
  .interact-hint {
    font-size: 10px;
  }
}

@container style(--gt-motion-preference: reduce) {
  .status-dot {
    animation: none;
  }
}
</style>
