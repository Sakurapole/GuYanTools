<template>
  <main class="splash" :class="[`splash--${theme}`, { 'splash--exiting': isExiting }]" aria-label="GY Tools 启动界面">
    <canvas ref="canvasRef" class="splash__canvas" aria-hidden="true"></canvas>

    <div class="splash__action" :class="{ 'splash__action--visible': isReady && !isExiting }">
      <button
        v-if="isReady && !isExiting"
        type="button"
        class="splash__enter"
        @click="enterApp"
      >
        进入应用
      </button>
    </div>
  </main>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import {
  getSplashAnimationPhase,
  getSplashExitProgress,
} from './animation';

type SplashTheme = 'light' | 'dark';
type Rgb = [number, number, number];

type Particle = {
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
  depthRatio: number;
  color: Rgb;
  baseSize: number;
  delay: number;
  spring: number;
  friction: number;
  phase: number;
  warpSpeed: number;
  alpha: number;
  previousScreenX: number | null;
  previousScreenY: number | null;
};

type Dust = {
  x: number;
  y: number;
  z: number;
  size: number;
  alpha: number;
  speed: number;
  phase: number;
};

type PageShard = {
  x: number;
  y: number;
  width: number;
  height: number;
  velocityX: number;
  velocityY: number;
  rotation: number;
  rotationSpeed: number;
  alpha: number;
  color: Rgb;
};

type ThemePalette = {
  background: string;
  backgroundRgb: Rgb;
  stops: [Rgb, Rgb, Rgb];
  text: string;
};

const canvasRef = ref<HTMLCanvasElement | null>(null);
const theme = ref<SplashTheme>(resolveTheme());
const isReady = ref(false);
const isExiting = ref(false);

const palettes: Record<SplashTheme, ThemePalette> = {
  light: {
    background: '#f7fbff',
    backgroundRgb: [247, 251, 255],
    stops: [
      [13, 91, 135],
      [47, 132, 190],
      [24, 111, 177],
    ],
    text: '#1e465a',
  },
  dark: {
    background: '#101923',
    backgroundRgb: [16, 25, 35],
    stops: [
      [104, 218, 255],
      [153, 225, 255],
      [220, 246, 255],
    ],
    text: '#e5f5ff',
  },
};

let animationFrame = 0;
let resizeObserver: ResizeObserver | null = null;
let removeConfigListener: (() => void) | undefined;
let removeExitListener: (() => void) | undefined;
let context: CanvasRenderingContext2D | null = null;
let startedAt = 0;
let lastFrameAt = 0;
let exitStartedAt = 0;
let exitNotified = false;
let width = 1;
let height = 1;
let devicePixelRatio = 1;
let particles: Particle[] = [];
let dust: Dust[] = [];
let pageShards: PageShard[] = [];
let ringPoints: Array<{ x: number; y: number; z: number }> = [];
let sheenProgress = -0.5;
let nextSheenTime = 2.45;

const camera = {
  pitch: 0.44,
  yaw: -1.05,
  roll: -0.09,
  distance: 440,
};

const interaction = {
  mouseX: 0,
  mouseY: 0,
  normX: 0,
  normY: 0,
  pointerActive: false,
  dragRotationX: 0,
  dragRotationY: 0,
};

function resolveTheme(): SplashTheme {
  return new URLSearchParams(window.location.search).get('theme') === 'dark' ? 'dark' : 'light';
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

function interpolateColor(start: Rgb, end: Rgb, amount: number): Rgb {
  return [
    Math.round(start[0] + (end[0] - start[0]) * amount),
    Math.round(start[1] + (end[1] - start[1]) * amount),
    Math.round(start[2] + (end[2] - start[2]) * amount),
  ];
}

function getVoxelColor(nx: number, depthRatio: number): Rgb {
  const stops = getPalette().stops;
  const scaled = clamp(nx, 0, 1) * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(scaled));
  const color = interpolateColor(stops[index], stops[index + 1], scaled - index);
  const shade = 1 - depthRatio * 0.32;
  return [
    Math.round(color[0] * shade),
    Math.round(color[1] * shade),
    Math.round(color[2] * (shade + depthRatio * 0.08)),
  ];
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

function createTextParticles(preserveState = false) {
  if (!context) return;
  const offscreen = document.createElement('canvas');
  const offscreenContext = offscreen.getContext('2d');
  if (!offscreenContext) return;

  offscreen.width = width;
  offscreen.height = height;
  const fontSize = Math.round(Math.min(width * 0.22, height * 0.4, 175));
  const step = Math.max(4, Math.round(fontSize / 27));
  offscreenContext.font = `800 ${fontSize}px Inter, "Segoe UI", system-ui, sans-serif`;
  offscreenContext.textAlign = 'center';
  offscreenContext.textBaseline = 'middle';
  offscreenContext.fillStyle = '#fff';
  offscreenContext.fillText('GY Tools', width / 2, height * 0.46);

  const image = offscreenContext.getImageData(0, 0, width, height).data;
  const basePoints: Array<{ x: number; y: number }> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (image[(y * width + x) * 4 + 3] < 128) continue;
      const point = { x: x - width / 2, y: y - height * 0.46 };
      basePoints.push(point);
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
    }
  }

  const spanX = Math.max(1, maxX - minX);
  const nextParticles: Particle[] = [];
  for (const point of basePoints) {
    const nx = (point.x - minX) / spanX;
    for (let layer = 0; layer < 3; layer += 1) {
      const depthRatio = layer / 2;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const radius = 140 + Math.random() * Math.max(width, height) * 0.72;
      const current = preserveState && particles.length > nextParticles.length
        ? particles[nextParticles.length]
        : undefined;
      nextParticles.push({
        x: current?.x ?? radius * Math.sin(phi) * Math.cos(theta) * 1.25,
        y: current?.y ?? radius * Math.sin(phi) * Math.sin(theta) * 0.85,
        z: current?.z ?? (Math.random() - 0.5) * 950 - 120,
        vx: current?.vx ?? 0,
        vy: current?.vy ?? 0,
        vz: current?.vz ?? 0,
        tx: point.x,
        ty: point.y,
        tz: (depthRatio - 0.5) * 30,
        nx,
        depthRatio,
        color: getVoxelColor(nx, depthRatio),
        baseSize: (depthRatio === 0 ? 1.85 : 1.45) * (width > 960 ? 1.2 : 1) + Math.random() * 0.45,
        delay: 0.52 + nx * 0.65 + depthRatio * 0.12 + Math.random() * 0.12,
        spring: 0.052 + Math.random() * 0.025,
        friction: 0.81 + Math.random() * 0.05,
        phase: Math.random() * Math.PI * 2,
        warpSpeed: 18 + Math.random() * 28,
        alpha: current?.alpha ?? 0,
        previousScreenX: null,
        previousScreenY: null,
      });
    }
  }
  particles = nextParticles;
}

function createDust() {
  dust = Array.from({ length: width > 960 ? 110 : 75 }, () => {
    const radius = 180 + Math.random() * 380;
    const angle = Math.random() * Math.PI * 2;
    const latitude = (Math.random() - 0.5) * Math.PI;
    return {
      x: Math.cos(angle) * Math.cos(latitude) * radius,
      y: Math.sin(latitude) * radius * 0.72,
      z: Math.sin(angle) * Math.cos(latitude) * radius,
      size: Math.random() * 1.4 + 0.5,
      alpha: Math.random() * 0.35 + 0.08,
      speed: (Math.random() - 0.5) * 0.004,
      phase: Math.random() * Math.PI * 2,
    };
  });
}

function createRing() {
  const ringRadiusX = Math.min(width, height) * 0.56;
  ringPoints = Array.from({ length: 96 }, (_, index) => {
    const angle = (index / 96) * Math.PI * 2;
    return { x: Math.cos(angle) * ringRadiusX, y: 0, z: Math.sin(angle) * ringRadiusX * 0.78 };
  });
}

function createPageShards() {
  const canvas = canvasRef.value;
  if (!canvas || !context) return;

  const snapshot = document.createElement('canvas');
  snapshot.width = canvas.width;
  snapshot.height = canvas.height;
  const snapshotContext = snapshot.getContext('2d');
  if (!snapshotContext) return;
  snapshotContext.drawImage(canvas, 0, 0);

  const button = document.querySelector<HTMLButtonElement>('.splash__enter');
  if (button) {
    const rect = button.getBoundingClientRect();
    const style = getComputedStyle(button);
    const x = rect.left * devicePixelRatio;
    const y = rect.top * devicePixelRatio;
    const buttonWidth = rect.width * devicePixelRatio;
    const buttonHeight = rect.height * devicePixelRatio;
    snapshotContext.fillStyle = style.backgroundColor;
    snapshotContext.strokeStyle = style.borderColor;
    snapshotContext.lineWidth = devicePixelRatio;
    snapshotContext.beginPath();
    snapshotContext.roundRect(x, y, buttonWidth, buttonHeight, 8 * devicePixelRatio);
    snapshotContext.fill();
    snapshotContext.stroke();
    snapshotContext.fillStyle = style.color;
    snapshotContext.font = `${style.fontWeight} ${parseFloat(style.fontSize) * devicePixelRatio}px ${style.fontFamily}`;
    snapshotContext.textAlign = 'center';
    snapshotContext.textBaseline = 'middle';
    snapshotContext.fillText(button.textContent?.trim() ?? '', x + buttonWidth / 2, y + buttonHeight / 2);
  }

  const image = snapshotContext.getImageData(0, 0, snapshot.width, snapshot.height).data;
  const cellSize = Math.max(20, Math.round(24 * devicePixelRatio));
  pageShards = [];
  for (let pixelY = 0; pixelY < snapshot.height; pixelY += cellSize) {
    for (let pixelX = 0; pixelX < snapshot.width; pixelX += cellSize) {
      const offset = (pixelY * snapshot.width + pixelX) * 4;
      const color: Rgb = [image[offset], image[offset + 1], image[offset + 2]];
      const x = pixelX / devicePixelRatio;
      const y = pixelY / devicePixelRatio;
      const nx = x / width - 0.5;
      const ny = y / height - 0.5;
      pageShards.push({
        x,
        y,
        width: cellSize / devicePixelRatio + 1,
        height: cellSize / devicePixelRatio + 1,
        velocityX: 100 + nx * 210 + Math.random() * 160,
        velocityY: ny * 110 + (Math.random() - 0.5) * 100,
        rotation: (Math.random() - 0.5) * 0.2,
        rotationSpeed: (Math.random() - 0.5) * 5,
        alpha: 0.82 + Math.random() * 0.18,
        color,
      });
    }
  }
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
  createDust();
  createRing();
}

function drawBackground(elapsed: number) {
  if (!context) return;
  const palette = getPalette();
  const centerX = width / 2;
  const centerY = height * 0.46;
  const [r, g, b] = palette.stops[0];
  context.globalCompositeOperation = 'source-over';
  context.fillStyle = palette.background;
  context.fillRect(0, 0, width, height);
  const glow = context.createRadialGradient(centerX, centerY, 8, centerX, centerY, Math.max(width, height) * 0.56);
  glow.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${Math.min(0.11, elapsed * 0.06)})`);
  glow.addColorStop(1, `rgba(${palette.backgroundRgb.join(', ')}, 0)`);
  context.fillStyle = glow;
  context.fillRect(0, 0, width, height);
}

function drawRing(elapsed: number, exitProgress = 0) {
  if (!context || ringPoints.length === 0) return;
  const [r, g, b] = getVoxelColor(0.35, 0);
  context.save();
  context.globalCompositeOperation = theme.value === 'dark' ? 'lighter' : 'source-over';
  context.strokeStyle = `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(0.24, elapsed * 0.12)) * (1 - exitProgress)})`;
  context.lineWidth = 1;
  context.beginPath();
  let started = false;
  for (let index = 0; index <= ringPoints.length; index += 1) {
    const point = ringPoints[index % ringPoints.length];
    const local = rotate3d(point.x, point.y, point.z, 0.34, elapsed * 0.22, -0.22);
    const world = rotate3d(local.x, local.y, local.z, camera.pitch, camera.yaw, camera.roll);
    const depth = 560 + world.z + camera.distance;
    if (depth <= 20) {
      started = false;
      continue;
    }
    const scale = 560 / depth;
    const x = width / 2 + world.x * scale;
    const y = height * 0.46 + world.y * scale;
    if (!started) context.moveTo(x, y);
    else context.lineTo(x, y);
    started = true;
  }
  context.stroke();
  context.restore();
}

function drawDust(elapsed: number, delta: number, exitProgress: number) {
  if (!context) return;
  const [r, g, b] = getVoxelColor(0.5, 0);
  context.globalCompositeOperation = theme.value === 'dark' ? 'lighter' : 'source-over';
  for (const star of dust) {
    const angle = star.speed * delta;
    const nextX = star.x * Math.cos(angle) - star.z * Math.sin(angle);
    const nextZ = star.x * Math.sin(angle) + star.z * Math.cos(angle);
    star.x = nextX;
    star.z = nextZ;
    const rotated = rotate3d(star.x, star.y, star.z, camera.pitch * 0.65, camera.yaw * 0.65, camera.roll);
    const depth = 560 + rotated.z + camera.distance;
    if (depth <= 20) continue;
    const scale = 560 / depth;
    const alpha = star.alpha * (0.6 + Math.sin(elapsed * 2.1 + star.phase) * 0.4) * (1 - exitProgress);
    context.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
    context.beginPath();
    context.arc(width / 2 + rotated.x * scale, height * 0.46 + rotated.y * scale, Math.max(0.4, star.size * scale), 0, Math.PI * 2);
    context.fill();
  }
}

function drawFormingParticles(elapsed: number, delta: number) {
  if (!context) return;
  context.globalCompositeOperation = theme.value === 'dark' ? 'lighter' : 'source-over';
  const renderList: Array<{ particle: Particle; x: number; y: number; depth: number; scale: number }> = [];
  const hover = Math.sin(elapsed * 1.8) * 4.5 * clamp((elapsed - 2) / 0.8, 0, 1);
  for (const particle of particles) {
    if (elapsed < particle.delay) {
      const emerge = clamp(elapsed / Math.max(0.25, particle.delay), 0, 1);
      particle.alpha = emerge * 0.65;
      const swirl = 0.006 * delta;
      const nextX = particle.x * Math.cos(swirl) - particle.z * Math.sin(swirl);
      const nextZ = particle.x * Math.sin(swirl) + particle.z * Math.cos(swirl);
      particle.x = nextX;
      particle.z = nextZ;
    } else {
      const dx = particle.tx - particle.x;
      const dy = particle.ty + hover - particle.y;
      const dz = particle.tz - particle.z;
      const distanceSq = dx * dx + dy * dy + dz * dz;
      particle.vx += dx * particle.spring * delta;
      particle.vy += dy * particle.spring * delta;
      particle.vz += dz * particle.spring * delta;
      if (distanceSq > 80) {
        const distance = Math.sqrt(distanceSq);
        const swirl = Math.min(0.6, distance * 0.004);
        particle.vx += (-dz / distance) * swirl * delta;
        particle.vz += (dx / distance) * swirl * delta;
      }
      particle.vx *= particle.friction ** delta;
      particle.vy *= particle.friction ** delta;
      particle.vz *= particle.friction ** delta;
      particle.x += particle.vx * delta;
      particle.y += particle.vy * delta;
      particle.z += particle.vz * delta;
      particle.alpha += (0.88 + Math.sin(elapsed * 3 + particle.phase) * 0.12 - particle.alpha) * 0.14 * delta;
    }

    const rotated = rotate3d(particle.x, particle.y, particle.z, camera.pitch, camera.yaw, camera.roll);
    const depth = 560 + rotated.z + camera.distance;
    if (depth <= 18 || particle.alpha <= 0.01) continue;
    const scale = 560 / depth;
    renderList.push({ particle, x: width / 2 + rotated.x * scale, y: height * 0.46 + rotated.y * scale, depth, scale });
  }

  renderList.sort((left, right) => right.depth - left.depth);
  for (const item of renderList) {
    const particle = item.particle;
    const [r, g, b] = particle.color;
    let sheenBoost = 0;
    if (sheenProgress > -0.35 && sheenProgress < 1.45) {
      const distance = Math.abs(particle.nx + particle.depthRatio * 0.18 - sheenProgress);
      if (distance < 0.15) sheenBoost = 1 - distance / 0.15;
    }
    const alpha = clamp(particle.alpha * clamp(item.scale * 0.95, 0.18, 1.15) + sheenBoost * 0.32, 0, 1);
    context.fillStyle = `rgba(${Math.min(255, r + sheenBoost * 125)}, ${Math.min(255, g + sheenBoost * 125)}, ${Math.min(255, b + sheenBoost * 125)}, ${alpha})`;
    context.beginPath();
    context.arc(item.x, item.y, Math.max(0.5, (particle.baseSize + sheenBoost) * item.scale), 0, Math.PI * 2);
    context.fill();
  }
}

function drawExitParticles(delta: number, progress: number) {
  if (!context) return;
  context.globalCompositeOperation = theme.value === 'dark' ? 'lighter' : 'source-over';
  const renderList: Array<{ particle: Particle; x: number; y: number; depth: number; scale: number }> = [];
  for (const particle of particles) {
    particle.z -= particle.warpSpeed * delta * (1 + progress * 2.8);
    particle.x *= 1 + 0.014 * delta;
    particle.y *= 1 + 0.014 * delta;
    particle.alpha = Math.max(0, 1 - progress * 1.45);
    const rotated = rotate3d(particle.x, particle.y, particle.z, camera.pitch, camera.yaw, camera.roll);
    const depth = 560 + rotated.z + camera.distance;
    if (depth <= 18) continue;
    const scale = 560 / depth;
    renderList.push({ particle, x: width / 2 + rotated.x * scale, y: height * 0.46 + rotated.y * scale, depth, scale });
  }
  renderList.sort((left, right) => right.depth - left.depth);
  for (const item of renderList) {
    const particle = item.particle;
    const [r, g, b] = particle.color;
    const alpha = clamp(particle.alpha * item.scale, 0, 1);
    if (particle.previousScreenX !== null && particle.previousScreenY !== null) {
      context.strokeStyle = `rgba(${r}, ${g}, ${b}, ${alpha * 0.9})`;
      context.lineWidth = Math.max(0.8, particle.baseSize * item.scale);
      context.beginPath();
      context.moveTo(particle.previousScreenX, particle.previousScreenY);
      context.lineTo(item.x, item.y);
      context.stroke();
    }
    context.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
    context.beginPath();
    context.arc(item.x, item.y, Math.max(0.5, particle.baseSize * item.scale), 0, Math.PI * 2);
    context.fill();
    particle.previousScreenX = item.x;
    particle.previousScreenY = item.y;
  }
}

function drawPageShards(progress: number, seconds: number) {
  if (!context) return;
  context.globalCompositeOperation = 'source-over';
  const [accentRed, accentGreen, accentBlue] = getPalette().stops[0];
  for (const shard of pageShards) {
    shard.x += shard.velocityX * seconds;
    shard.y += shard.velocityY * seconds;
    shard.velocityX += 46 * seconds;
    shard.velocityY += 20 * seconds;
    shard.rotation += shard.rotationSpeed * seconds;
    const [r, g, b] = shard.color;
    context.save();
    context.translate(shard.x + shard.width / 2, shard.y + shard.height / 2);
    context.rotate(shard.rotation);
    context.fillStyle = `rgba(${r}, ${g}, ${b}, ${shard.alpha * (1 - progress)})`;
    context.fillRect(-shard.width / 2, -shard.height / 2, shard.width, shard.height);
    context.strokeStyle = `rgba(${accentRed}, ${accentGreen}, ${accentBlue}, ${0.12 * (1 - progress)})`;
    context.lineWidth = 0.65;
    context.strokeRect(-shard.width / 2, -shard.height / 2, shard.width, shard.height);
    context.restore();
  }
}

function render(now: number) {
  if (!context) return;
  const elapsed = (now - startedAt) / 1000;
  const delta = Math.min((now - (lastFrameAt || now)) / 16.667, 2.2);
  const seconds = Math.min((now - (lastFrameAt || now)) / 1000, 0.04);
  lastFrameAt = now;
  const phase = getSplashAnimationPhase(elapsed * 1000);
  const exitProgress = isExiting.value ? getSplashExitProgress(now - exitStartedAt) : 0;

  if (!isExiting.value) {
    drawBackground(elapsed);
    const intro = easeInOutQuart((elapsed - 0.35) / 2.05);
    const targetPitch = 0.44 * (1 - intro) + interaction.dragRotationX;
    const targetYaw = -1.05 * (1 - intro) + interaction.dragRotationY;
    const targetRoll = -0.09 * (1 - intro);
    const targetDistance = 440 * (1 - intro);
    camera.pitch += (targetPitch - camera.pitch) * 0.11 * delta;
    camera.yaw += (targetYaw - camera.yaw) * 0.11 * delta;
    camera.roll += (targetRoll - camera.roll) * 0.11 * delta;
    camera.distance += (targetDistance - camera.distance) * 0.11 * delta;
    drawRing(elapsed);
    drawDust(elapsed, delta, 0);
    if (elapsed >= nextSheenTime) {
      sheenProgress = -0.35;
      nextSheenTime = elapsed + 4.2;
    }
    if (sheenProgress < 1.45) sheenProgress += 0.024 * delta;
    drawFormingParticles(elapsed, delta);
    if (phase === 'ready' && !isReady.value) isReady.value = true;
  } else {
    context.clearRect(0, 0, width, height);
    drawPageShards(exitProgress, seconds);
    drawRing((now - startedAt) / 1000, exitProgress);
    drawExitParticles(delta, exitProgress);
    if (exitProgress >= 1 && !exitNotified) {
      exitNotified = true;
      window.ipcRenderer?.send('splash-exit-finished');
      return;
    }
  }

  animationFrame = window.requestAnimationFrame(render);
}

function updateTheme(nextTheme: unknown) {
  if (nextTheme !== 'light' && nextTheme !== 'dark' || isExiting.value) return;
  theme.value = nextTheme;
  createTextParticles(true);
  createDust();
}

function enterApp() {
  if (!isReady.value || isExiting.value) return;
  window.ipcRenderer?.send('splash-enter-app');
}

function startExit() {
  if (isExiting.value) return;
  createPageShards();
  isExiting.value = true;
  isReady.value = false;
  exitStartedAt = performance.now();
  exitNotified = false;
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
  removeExitListener = window.ipcRenderer?.on('splash-start-exit', startExit);
  removeConfigListener = window.ipcRenderer?.on(
    'app-config:changed',
    (config: { appearance?: { theme?: unknown } }) => updateTheme(config.appearance?.theme)
  );
});

onBeforeUnmount(() => {
  window.cancelAnimationFrame(animationFrame);
  resizeObserver?.disconnect();
  removeConfigListener?.();
  removeExitListener?.();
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
  --splash-primary: #0d5b87;
  --splash-secondary: #2f84be;
  --splash-text: #1e465a;
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  color: var(--splash-text);
  background: transparent;
  isolation: isolate;
}

.splash--dark {
  --splash-background: #101923;
  --splash-primary: #68daff;
  --splash-secondary: #99e1ff;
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
  border: 1px solid color-mix(in srgb, var(--splash-primary) 62%, transparent);
  border-radius: 8px;
  color: var(--splash-text);
  background: color-mix(in srgb, var(--splash-primary) 18%, var(--splash-background));
  box-shadow: 0 8px 24px color-mix(in srgb, var(--splash-primary) 22%, transparent);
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
  box-shadow: 0 10px 28px color-mix(in srgb, var(--splash-primary) 32%, transparent);
}

.splash__enter:focus-visible {
  outline: 2px solid var(--splash-secondary);
  outline-offset: 3px;
}

.splash__enter:active {
  transform: translateY(1px);
}
</style>
