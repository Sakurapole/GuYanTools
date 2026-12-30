<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { isAppMotionReduced, watchAppMotion } from '@/windows/app_motion';
import type { TaskSwitcherMode } from './task_switcher_mode';
import {
  getTaskSwitcherVortexFocus,
  type TaskSwitcherParticlePhase,
  type TaskSwitcherVortexFocus,
} from './task_switcher_particles';
import {
  captureTaskSwitcherContent,
  captureTaskSwitcherContentLeaveState,
  createTaskSwitcherContentParticles,
  stepTaskSwitcherContentParticles,
  type TaskSwitcherContentParticle,
} from './task_switcher_content_particles';
import { TASK_SWITCHER_ENTER_MS, TASK_SWITCHER_LEAVE_MS } from './task_switcher_transition';

const props = defineProps<{
  phase: TaskSwitcherParticlePhase;
  mode: TaskSwitcherMode;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);

let rafId = 0;
let viewportWidth = 0;
let viewportHeight = 0;
let dpr = 1;
let activePhase: TaskSwitcherParticlePhase = 'idle';
let phaseStartTime = 0;
let focus: TaskSwitcherVortexFocus | null = null;
let contentSurface: HTMLCanvasElement | null = null;
let contentParticles: TaskSwitcherContentParticle[] = [];
let phaseRequestId = 0;
let renderContext: CanvasRenderingContext2D | null = null;

const CONTENT_SOURCE_SELECTOR = '[data-task-switcher-particle-source]';
const CONTENT_HIDDEN_ATTRIBUTE = 'data-task-switcher-particle-hidden';

function setContentSourcesHidden(hidden: boolean) {
  document.querySelectorAll<HTMLElement>(CONTENT_SOURCE_SELECTOR).forEach((element) => {
    if (hidden) {
      element.setAttribute(CONTENT_HIDDEN_ATTRIBUTE, '');
    } else {
      element.removeAttribute(CONTENT_HIDDEN_ATTRIBUTE);
    }
  });
}

let stopWatchingMotion: (() => void) | undefined;

function stopLoop(clear = false) {
  if (rafId) {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (clear) {
    clearCanvas();
  }
}

function clearCanvas() {
  const canvas = canvasRef.value;
  const ctx = getRenderContext();
  if (!canvas || !ctx) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

function getRenderContext(): CanvasRenderingContext2D | null {
  if (renderContext) return renderContext;
  const canvas = canvasRef.value;
  if (!canvas) return null;
  renderContext = canvas.getContext('2d', { alpha: true, desynchronized: true });
  return renderContext;
}

function syncCanvasSize() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const nextWidth = Math.max(1, window.innerWidth || canvas.clientWidth || 1280);
  const nextHeight = Math.max(1, window.innerHeight || canvas.clientHeight || 800);
  const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
  focus = getTaskSwitcherVortexFocus(nextWidth, nextHeight, props.mode);

  if (nextWidth === viewportWidth && nextHeight === viewportHeight && nextDpr === dpr) {
    return;
  }

  viewportWidth = nextWidth;
  viewportHeight = nextHeight;
  dpr = nextDpr;
  canvas.width = Math.round(viewportWidth * dpr);
  canvas.height = Math.round(viewportHeight * dpr);
}

function renderContentParticles(ctx: CanvasRenderingContext2D) {
  if (contentParticles.length === 0) return;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, viewportWidth, viewportHeight);
  for (const particle of contentParticles) {
    if (particle.alpha <= 0.005) continue;

    const halfWidth = Math.max(0.5, (particle.width * particle.scale) / 2);
    const halfHeight = Math.max(0.5, (particle.height * particle.scale) / 2);
    const cosine = Math.cos(particle.rotation);
    const sine = Math.sin(particle.rotation);
    ctx.globalAlpha = Math.min(1, particle.alpha * particle.baseAlpha);
    ctx.fillStyle = `rgb(${particle.red}, ${particle.green}, ${particle.blue})`;
    const topLeftX = particle.x - halfWidth * cosine + halfHeight * sine;
    const topLeftY = particle.y - halfWidth * sine - halfHeight * cosine;
    const topRightX = particle.x + halfWidth * cosine + halfHeight * sine;
    const topRightY = particle.y + halfWidth * sine - halfHeight * cosine;
    const bottomRightX = particle.x + halfWidth * cosine - halfHeight * sine;
    const bottomRightY = particle.y + halfWidth * sine + halfHeight * cosine;
    const bottomLeftX = particle.x - halfWidth * cosine - halfHeight * sine;
    const bottomLeftY = particle.y - halfWidth * sine + halfHeight * cosine;

    ctx.beginPath();
    ctx.moveTo(topLeftX, topLeftY);
    ctx.lineTo(topRightX, topRightY);
    ctx.lineTo(bottomRightX, bottomRightY);
    ctx.lineTo(bottomLeftX, bottomLeftY);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function tick(now: number) {
  const ctx = getRenderContext();
  if (!ctx || !focus || activePhase === 'idle') {
    activePhase = 'idle';
    setContentSourcesHidden(false);
    stopLoop(true);
    return;
  }

  const duration = activePhase === 'entering' ? TASK_SWITCHER_ENTER_MS : TASK_SWITCHER_LEAVE_MS;
  const progress = Math.max(0, now - phaseStartTime) / duration;
  if (progress >= 1) {
    if (activePhase === 'entering') setContentSourcesHidden(false);
    activePhase = 'idle';
    contentParticles = [];
    stopLoop(true);
    return;
  }

  stepTaskSwitcherContentParticles(contentParticles, activePhase, progress, focus);
  renderContentParticles(ctx);
  rafId = window.requestAnimationFrame(tick);
}

async function startPhase(nextPhase: TaskSwitcherParticlePhase) {
  const requestId = ++phaseRequestId;
  stopLoop(false);
  if (nextPhase === 'idle' || nextPhase === 'entering' || isAppMotionReduced()) {
    activePhase = 'idle';
    contentParticles = [];
    setContentSourcesHidden(false);
    clearCanvas();
    return;
  }

  const interruptedEnter = nextPhase === 'leaving' && activePhase === 'entering';
  activePhase = nextPhase;
  if (nextPhase === 'entering') {
    // 保持真实 DOM 可交互。html2canvas 只克隆文档，onclone 会还原截图副本的
    // 过渡状态；不再用隐藏属性覆盖真实面板，避免截图期间出现点击死区。
    contentSurface = null;
    contentParticles = [];
  }

  if (!interruptedEnter) {
    const captured = await captureTaskSwitcherContent();
    if (requestId !== phaseRequestId || !canvasRef.value) return;
    contentSurface = captured ?? contentSurface;
    syncCanvasSize();
    contentParticles =
      contentSurface && focus ? createTaskSwitcherContentParticles(contentSurface, focus) : [];
  }

  if (!focus || !contentParticles.length) {
    activePhase = 'idle';
    if (!interruptedEnter) setContentSourcesHidden(false);
    clearCanvas();
    return;
  }
  if (nextPhase === 'leaving') {
    if (!interruptedEnter) stepTaskSwitcherContentParticles(contentParticles, 'entering', 1, focus);
    captureTaskSwitcherContentLeaveState(contentParticles, focus);
    setContentSourcesHidden(true);
  }

  phaseStartTime = performance.now();
  rafId = window.requestAnimationFrame(tick);
}

function handleResize() {
  if (!canvasRef.value) return;
  syncCanvasSize();
}

onMounted(() => {
  stopWatchingMotion = watchAppMotion((reduced) => {
    if (reduced) void startPhase('idle');
  });
  window.addEventListener('resize', handleResize);
  if (props.phase !== 'idle') {
    void startPhase(props.phase);
  }
});

watch(
  () => props.phase,
  (nextPhase, prevPhase) => {
    if (nextPhase === prevPhase) return;
    if (!canvasRef.value) return;
    void startPhase(nextPhase);
  }
);

onBeforeUnmount(() => {
  stopWatchingMotion?.();
  phaseRequestId += 1;
  setContentSourcesHidden(false);
  window.removeEventListener('resize', handleResize);
  stopLoop(false);
  renderContext = null;
});
</script>

<template>
  <canvas ref="canvasRef" class="task-switcher__particle-canvas" aria-hidden="true" />
</template>

<style scoped lang="scss">
.task-switcher__particle-canvas {
  position: fixed;
  z-index: calc(var(--ui-z-topbar) + 23);
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
