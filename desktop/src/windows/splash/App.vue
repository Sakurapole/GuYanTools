<template>
  <main class="splash" :class="`splash--${theme}`" aria-label="GY Tools 启动界面">
    <canvas ref="canvasRef" class="splash__canvas" aria-hidden="true"></canvas>

    <div class="splash__action" :class="{ 'splash__action--visible': isReady }">
      <button v-if="isReady" type="button" class="splash__enter" @click="enterApp">
        进入应用
      </button>
    </div>
  </main>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

type SplashTheme = 'light' | 'dark';

type Particle = {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number;
  depthRatio: number;
  color: [number, number, number];
  size: number;
  delay: number;
  spring: number;
  friction: number;
  phase: number;
  alpha: number;
};

type Dust = {
  x: number;
  y: number;
  z: number;
  radius: number;
  alpha: number;
  phase: number;
};

type ThemePalette = {
  background: string;
  backgroundRgb: [number, number, number];
  primary: [number, number, number];
  secondary: [number, number, number];
  text: string;
  buttonText: string;
};

const canvasRef = ref<HTMLCanvasElement | null>(null);
const theme = ref<SplashTheme>(resolveTheme());
const isReady = ref(false);

const palettes: Record<SplashTheme, ThemePalette> = {
  light: {
    background: '#f7fbff',
    backgroundRgb: [247, 251, 255],
    primary: [74, 160, 222],
    secondary: [92, 157, 237],
    text: '#1e465a',
    buttonText: '#1e465a',
  },
  dark: {
    background: '#101923',
    backgroundRgb: [16, 25, 35],
    primary: [102, 204, 255],
    secondary: [138, 217, 255],
    text: '#e5f5ff',
    buttonText: '#163548',
  },
};

let animationFrame = 0;
let resizeObserver: ResizeObserver | null = null;
let removeConfigListener: (() => void) | undefined;
let startedAt = 0;
let lastFrameAt = 0;
let width = 1;
let height = 1;
let devicePixelRatio = 1;
let particles: Particle[] = [];
let dust: Dust[] = [];
let ringPoints: Array<{ x: number; y: number; z: number }> = [];
let context: CanvasRenderingContext2D | null = null;

const camera = {
  pitch: 0.35,
  yaw: -0.72,
  roll: -0.05,
  distance: 360,
};

function resolveTheme(): SplashTheme {
  const value = new URLSearchParams(window.location.search).get('theme');
  return value === 'dark' ? 'dark' : 'light';
}

function getPalette() {
  return palettes[theme.value];
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function easeInOutQuart(value: number) {
  const progress = clamp(value, 0, 1);
  return progress < 0.5
    ? 8 * progress ** 4
    : 1 - ((-2 * progress + 2) ** 4) / 2;
}

function rotate3d(x: number, y: number, z: number, pitch: number, yaw: number, roll: number) {
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const yawX = x * cosYaw - z * sinYaw;
  const yawZ = x * sinYaw + z * cosYaw;

  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  const pitchY = y * cosPitch - yawZ * sinPitch;
  const pitchZ = y * sinPitch + yawZ * cosPitch;

  const cosRoll = Math.cos(roll);
  const sinRoll = Math.sin(roll);
  return {
    x: yawX * cosRoll - pitchY * sinRoll,
    y: yawX * sinRoll + pitchY * cosRoll,
    z: pitchZ,
  };
}

function interpolateColor(start: [number, number, number], end: [number, number, number], amount: number) {
  return [
    Math.round(start[0] + (end[0] - start[0]) * amount),
    Math.round(start[1] + (end[1] - start[1]) * amount),
    Math.round(start[2] + (end[2] - start[2]) * amount),
  ] as [number, number, number];
}

function createTextParticles(preserveState = false) {
  if (!context) return;

  const offscreen = document.createElement('canvas');
  const offscreenContext = offscreen.getContext('2d');
  if (!offscreenContext) return;

  offscreen.width = width;
  offscreen.height = height;
  const fontSize = Math.round(Math.min(width * 0.22, height * 0.4, 176));
  const step = Math.max(5, Math.round(fontSize / 28));
  offscreenContext.font = `800 ${fontSize}px Inter, "Segoe UI", system-ui, sans-serif`;
  offscreenContext.textAlign = 'center';
  offscreenContext.textBaseline = 'middle';
  offscreenContext.fillStyle = '#fff';
  offscreenContext.fillText('GY Tools', width / 2, height * 0.46);

  const image = offscreenContext.getImageData(0, 0, width, height).data;
  const points: Array<{ x: number; y: number }> = [];
  let minX = Infinity;
  let maxX = -Infinity;

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (image[(y * width + x) * 4 + 3] < 128) continue;
      const point = { x: x - width / 2, y: y - height * 0.46 };
      points.push(point);
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
    }
  }

  const spanX = Math.max(1, maxX - minX);
  const palette = getPalette();
  const nextParticles: Particle[] = [];
  const layers = 3;
  const totalDepth = 34;

  for (const point of points) {
    const nx = (point.x - minX) / spanX;
    for (let layer = 0; layer < layers; layer += 1) {
      const depthRatio = layer / (layers - 1);
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const radius = 150 + Math.random() * Math.max(width, height) * 0.58;
      const color = interpolateColor(palette.primary, palette.secondary, nx * 0.72 + depthRatio * 0.28);
      nextParticles.push({
        x: preserveState ? point.x : radius * Math.sin(phi) * Math.cos(theta) * 1.2,
        y: preserveState ? point.y : radius * Math.sin(phi) * Math.sin(theta) * 0.78,
        z: preserveState ? (depthRatio - 0.5) * totalDepth : (Math.random() - 0.5) * 850 - 120,
        tx: point.x,
        ty: point.y,
        tz: (depthRatio - 0.5) * totalDepth,
        nx,
        depthRatio,
        color,
        size: (depthRatio === 0 ? 1.9 : 1.45) + Math.random() * 0.45,
        delay: 0.25 + nx * 0.75 + depthRatio * 0.1 + Math.random() * 0.1,
        spring: 0.052 + Math.random() * 0.022,
        friction: 0.81 + Math.random() * 0.05,
        phase: Math.random() * Math.PI * 2,
        alpha: preserveState ? 1 : 0,
      });
    }
  }

  particles = nextParticles;
  dust = Array.from({ length: width > 960 ? 110 : 72 }, () => {
    const radius = 180 + Math.random() * 380;
    const angle = Math.random() * Math.PI * 2;
    const latitude = (Math.random() - 0.5) * Math.PI;
    return {
      x: Math.cos(angle) * Math.cos(latitude) * radius,
      y: Math.sin(latitude) * radius * 0.72,
      z: Math.sin(angle) * Math.cos(latitude) * radius,
      radius: Math.random() * 1.5 + 0.5,
      alpha: Math.random() * 0.3 + 0.08,
      phase: Math.random() * Math.PI * 2,
    };
  });

  const ringRadius = Math.min(width, height) * 0.56;
  ringPoints = Array.from({ length: 96 }, (_, index) => {
    const angle = (index / 96) * Math.PI * 2;
    return {
      x: Math.cos(angle) * ringRadius,
      y: 0,
      z: Math.sin(angle) * ringRadius * 0.78,
    };
  });
}

function resizeCanvas(preserveState = true) {
  const canvas = canvasRef.value;
  if (!canvas || !context) return;

  const rect = canvas.getBoundingClientRect();
  width = Math.max(1, Math.floor(rect.width));
  height = Math.max(1, Math.floor(rect.height));
  devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(width * devicePixelRatio);
  canvas.height = Math.floor(height * devicePixelRatio);
  context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  createTextParticles(preserveState);
}

function drawBackground(elapsed: number) {
  if (!context) return;
  const palette = getPalette();
  const centerX = width / 2;
  const centerY = height * 0.46;
  context.globalCompositeOperation = 'source-over';
  context.fillStyle = palette.background;
  context.fillRect(0, 0, width, height);

  const glow = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, Math.max(width, height) * 0.62);
  const [r, g, b] = palette.primary;
  glow.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${0.1 + Math.min(elapsed * 0.02, 0.05)})`);
  glow.addColorStop(1, `rgba(${palette.backgroundRgb.join(', ')}, 0)`);
  context.fillStyle = glow;
  context.fillRect(0, 0, width, height);
}

function drawRing(elapsed: number) {
  if (!context || ringPoints.length === 0) return;
  const palette = getPalette();
  const [r, g, b] = palette.primary;
  const centerX = width / 2;
  const centerY = height * 0.46;
  const spin = elapsed * 0.22;
  const pitch = camera.pitch + 0.34;
  const roll = camera.roll - 0.22;

  context.save();
  context.globalCompositeOperation = 'lighter';
  context.strokeStyle = `rgba(${r}, ${g}, ${b}, ${Math.min(0.28, elapsed * 0.14)})`;
  context.lineWidth = 1;
  context.beginPath();

  ringPoints.forEach((point, index) => {
    const local = rotate3d(point.x, point.y, point.z, pitch, spin, roll);
    const projected = rotate3d(local.x, local.y, local.z, camera.pitch, camera.yaw, camera.roll);
    const depth = 560 + projected.z + camera.distance;
    if (depth <= 20) return;
    const scale = 560 / depth;
    const x = centerX + projected.x * scale;
    const y = centerY + projected.y * scale;
    if (index === 0) context?.moveTo(x, y);
    else context?.lineTo(x, y);
  });
  context.stroke();
  context.restore();
}

function render(now: number) {
  if (!context) return;
  const elapsed = (now - startedAt) / 1000;
  const delta = Math.min((now - (lastFrameAt || now)) / 16.667, 2.2);
  lastFrameAt = now;
  const centerX = width / 2;
  const centerY = height * 0.46;
  const intro = easeInOutQuart((elapsed - 0.12) / 2.25);
  const settled = elapsed >= 2.7;
  const palette = getPalette();

  drawBackground(elapsed);
  camera.pitch += ((0.08 + Math.sin(elapsed * 0.8) * 0.045) - camera.pitch) * 0.045 * delta;
  camera.yaw += ((-0.04 + Math.cos(elapsed * 0.62) * 0.08) - camera.yaw) * 0.045 * delta;
  camera.distance += ((360 * (1 - intro) + 16) - camera.distance) * 0.06 * delta;
  drawRing(elapsed);

  context.globalCompositeOperation = 'lighter';
  for (const star of dust) {
    const angle = 0.0024 * delta;
    const x = star.x * Math.cos(angle) - star.z * Math.sin(angle);
    const z = star.x * Math.sin(angle) + star.z * Math.cos(angle);
    star.x = x;
    star.z = z;
    const rotated = rotate3d(star.x, star.y, star.z, camera.pitch * 0.7, camera.yaw * 0.7, camera.roll);
    const depth = 560 + rotated.z + camera.distance;
    if (depth <= 20) continue;
    const scale = 560 / depth;
    const twinkle = 0.65 + Math.sin(elapsed * 2 + star.phase) * 0.35;
    const [r, g, b] = palette.primary;
    context.fillStyle = `rgba(${r}, ${g}, ${b}, ${star.alpha * twinkle * clamp(scale, 0.1, 1)})`;
    context.beginPath();
    context.arc(centerX + rotated.x * scale, centerY + rotated.y * scale, Math.max(0.4, star.radius * scale), 0, Math.PI * 2);
    context.fill();
  }

  const renderList: Array<{ particle: Particle; x: number; y: number; depth: number; scale: number }> = [];
  for (const particle of particles) {
    if (elapsed < particle.delay) {
      particle.alpha = clamp(elapsed / Math.max(0.25, particle.delay), 0, 1) * 0.68;
      const angle = 0.006 * delta;
      const x = particle.x * Math.cos(angle) - particle.z * Math.sin(angle);
      const z = particle.x * Math.sin(angle) + particle.z * Math.cos(angle);
      particle.x = x;
      particle.z = z;
    } else {
      const hover = Math.sin(elapsed * 1.6 + particle.phase) * 3.5 * clamp((elapsed - 2) / 0.7, 0, 1);
      const dx = particle.tx - particle.x;
      const dy = particle.ty + hover - particle.y;
      const dz = particle.tz - particle.z;
      particle.x += dx * particle.spring * delta;
      particle.y += dy * particle.spring * delta;
      particle.z += dz * particle.spring * delta;
      particle.alpha += (0.9 + Math.sin(elapsed * 2.8 + particle.phase) * 0.08 - particle.alpha) * 0.12 * delta;
    }

    const rotated = rotate3d(particle.x, particle.y, particle.z, camera.pitch, camera.yaw, camera.roll);
    const depth = 560 + rotated.z + camera.distance;
    if (depth <= 20) continue;
    const scale = 560 / depth;
    renderList.push({
      particle,
      x: centerX + rotated.x * scale,
      y: centerY + rotated.y * scale,
      depth,
      scale,
    });
  }

  renderList.sort((a, b) => b.depth - a.depth);
  for (const item of renderList) {
    const [r, g, b] = item.particle.color;
    const alpha = clamp(item.particle.alpha * clamp(item.scale, 0.18, 1.1), 0, 1);
    context.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
    context.beginPath();
    context.arc(item.x, item.y, Math.max(0.5, item.particle.size * item.scale), 0, Math.PI * 2);
    context.fill();
  }

  if (settled && !isReady.value) {
    isReady.value = true;
  }
  animationFrame = window.requestAnimationFrame(render);
}

function updateTheme(nextTheme: unknown) {
  if (nextTheme !== 'light' && nextTheme !== 'dark') return;
  theme.value = nextTheme;
  createTextParticles(true);
}

function enterApp() {
  window.ipcRenderer?.send('splash-enter-app');
}

onMounted(() => {
  const canvas = canvasRef.value;
  if (!canvas) return;
  context = canvas.getContext('2d');
  if (!context) return;

  resizeObserver = new ResizeObserver(() => resizeCanvas(true));
  resizeObserver.observe(canvas);
  resizeCanvas(false);
  startedAt = performance.now();
  animationFrame = window.requestAnimationFrame(render);
  removeConfigListener = window.ipcRenderer?.on('app-config:changed', (config: { appearance?: { theme?: unknown } }) => {
    updateTheme(config.appearance?.theme);
  });
});

onBeforeUnmount(() => {
  window.cancelAnimationFrame(animationFrame);
  resizeObserver?.disconnect();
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
  overflow: hidden;
}

body {
  background: transparent;
}
</style>

<style scoped>
.splash {
  --splash-background: #f7fbff;
  --splash-primary: #4aa0de;
  --splash-secondary: #5c9ded;
  --splash-text: #1e465a;
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  color: var(--splash-text);
  background: var(--splash-background);
  isolation: isolate;
}

.splash--dark {
  --splash-background: #101923;
  --splash-primary: #66ccff;
  --splash-secondary: #8ad9ff;
  --splash-text: #e5f5ff;
}

.splash__canvas {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

.splash__action {
  position: absolute;
  right: 0;
  bottom: clamp(28px, 6vh, 56px);
  left: 0;
  z-index: 2;
  display: flex;
  justify-content: center;
  min-height: 44px;
  pointer-events: none;
}

.splash__enter {
  min-width: 132px;
  height: 44px;
  padding: 0 24px;
  border: 1px solid color-mix(in srgb, var(--splash-primary) 58%, transparent);
  border-radius: 8px;
  color: var(--splash-text);
  background: color-mix(in srgb, var(--splash-primary) 18%, var(--splash-background));
  box-shadow: 0 8px 24px color-mix(in srgb, var(--splash-primary) 18%, transparent);
  cursor: pointer;
  font: inherit;
  font-size: 14px;
  font-weight: 650;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 350ms ease, transform 350ms ease, background 180ms ease, box-shadow 180ms ease;
}

.splash__action--visible {
  pointer-events: auto;
}

.splash__action--visible .splash__enter {
  opacity: 1;
  transform: translateY(0);
}

.splash__enter:hover {
  background: color-mix(in srgb, var(--splash-primary) 30%, var(--splash-background));
  box-shadow: 0 10px 28px color-mix(in srgb, var(--splash-primary) 28%, transparent);
}

.splash__enter:focus-visible {
  outline: 2px solid var(--splash-secondary);
  outline-offset: 3px;
}

.splash__enter:active {
  transform: translateY(1px);
}
</style>
