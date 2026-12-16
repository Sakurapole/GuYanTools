<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { TaskSwitcherMode } from './task_switcher_mode';
import {
  TASK_SWITCHER_ORBITAL_ARCS,
  captureParticlesForLeave,
  createTaskSwitcherParticles,
  getTaskSwitcherVortexFocus,
  getVortexArcEnvelope,
  resolveTaskSwitcherParticlePalette,
  stepTaskSwitcherParticles,
  type TaskSwitcherParticle,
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

const props = withDefaults(
  defineProps<{
    phase: TaskSwitcherParticlePhase;
    mode: TaskSwitcherMode;
    theme?: string | null;
  }>(),
  {
    theme: null,
  }
);

const canvasRef = ref<HTMLCanvasElement | null>(null);

let rafId = 0;
let viewportWidth = 0;
let viewportHeight = 0;
let dpr = 1;
let activePhase: TaskSwitcherParticlePhase = 'idle';
let phaseStartTime = 0;
let particles: TaskSwitcherParticle[] = [];
let focus: TaskSwitcherVortexFocus | null = null;
let seededMode: TaskSwitcherMode = props.mode;
let contentSurface: HTMLCanvasElement | null = null;
let contentParticles: TaskSwitcherContentParticle[] = [];
let phaseRequestId = 0;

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

function isReducedMotionPreferred(): boolean {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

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
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

function syncCanvasSize() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const nextWidth = Math.max(1, window.innerWidth || canvas.clientWidth || 1280);
  const nextHeight = Math.max(1, window.innerHeight || canvas.clientHeight || 800);
  const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

  if (nextWidth === viewportWidth && nextHeight === viewportHeight && nextDpr === dpr) {
    return;
  }

  viewportWidth = nextWidth;
  viewportHeight = nextHeight;
  dpr = nextDpr;
  canvas.width = Math.round(viewportWidth * dpr);
  canvas.height = Math.round(viewportHeight * dpr);
  focus = getTaskSwitcherVortexFocus(viewportWidth, viewportHeight, props.mode);
}

function ensureParticleField(forceRebuild = false) {
  syncCanvasSize();
  if (forceRebuild || particles.length === 0 || seededMode !== props.mode) {
    seededMode = props.mode;
    focus = getTaskSwitcherVortexFocus(viewportWidth, viewportHeight, props.mode);
    particles = createTaskSwitcherParticles(viewportWidth, viewportHeight, props.mode);
  } else if (!focus) {
    focus = getTaskSwitcherVortexFocus(viewportWidth, viewportHeight, props.mode);
  }
}

function drawStarSpark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outerRadius: number,
  rotation: number,
  fillStyle: string,
  coreStyle: string
) {
  const innerRadius = outerRadius * 0.28;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.beginPath();
  for (let point = 0; point < 4; point += 1) {
    const outerAngle = (point * Math.PI) / 2;
    const innerAngle = outerAngle + Math.PI / 4;
    const ox = Math.cos(outerAngle) * outerRadius;
    const oy = Math.sin(outerAngle) * outerRadius;
    const ix = Math.cos(innerAngle) * innerRadius;
    const iy = Math.sin(innerAngle) * innerRadius;
    if (point === 0) {
      ctx.moveTo(ox, oy);
    } else {
      ctx.lineTo(ox, oy);
    }
    ctx.quadraticCurveTo(0, 0, ix, iy);
  }
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, 0, Math.max(0.7, outerRadius * 0.26), 0, Math.PI * 2);
  ctx.fillStyle = coreStyle;
  ctx.fill();
  ctx.restore();
}

function renderFrame(
  ctx: CanvasRenderingContext2D,
  currentFocus: TaskSwitcherVortexFocus,
  phase: Exclude<TaskSwitcherParticlePhase, 'idle'>,
  progress: number
) {
  const palette = resolveTaskSwitcherParticlePalette(props.theme);
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, viewportWidth, viewportHeight);
  ctx.globalCompositeOperation = palette.compositeMode;

  const arcEnvelope = getVortexArcEnvelope(phase, progress);
  const [ar, ag, ab] = palette.arcRgb;
  const [hr, hg, hb] = palette.coreHighlight;

  if (arcEnvelope > 0.005) {
    const coreRadius = Math.max(90, Math.min(currentFocus.rx, currentFocus.ry) * 0.92);
    const radialScale = phase === 'entering' ? 1.15 - progress * 0.25 : 0.85 + progress * 0.4;
    const coreGlow = ctx.createRadialGradient(
      currentFocus.cx,
      currentFocus.cy,
      0,
      currentFocus.cx,
      currentFocus.cy,
      coreRadius * radialScale
    );
    coreGlow.addColorStop(
      0,
      `rgba(${ar}, ${ag}, ${ab}, ${(arcEnvelope * palette.glowCoreAlpha).toFixed(4)})`
    );
    coreGlow.addColorStop(
      0.55,
      `rgba(${ar}, ${ag}, ${ab}, ${(arcEnvelope * palette.glowCoreAlpha * 0.36).toFixed(4)})`
    );
    coreGlow.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
    ctx.fillStyle = coreGlow;
    ctx.beginPath();
    ctx.arc(currentFocus.cx, currentFocus.cy, coreRadius * radialScale, 0, Math.PI * 2);
    ctx.fill();

    const baseRingRadius = Math.max(
      72,
      Math.min(currentFocus.rx, currentFocus.ry / currentFocus.aspectY)
    );
    const ringBreath =
      phase === 'entering'
        ? 1.24 - 0.34 * (1 - Math.pow(1 - progress, 2.4))
        : 0.88 + 0.46 * Math.pow(progress, 1.2);

    ctx.save();
    ctx.translate(currentFocus.cx, currentFocus.cy);
    ctx.scale(1, currentFocus.aspectY);

    for (const arc of TASK_SWITCHER_ORBITAL_ARCS) {
      const radius = baseRingRadius * arc.radiusFactor * ringBreath;
      const angleOffset =
        arc.startAngle + arc.angularVelocity * (phase === 'entering' ? progress : progress * 1.15);
      const endAngle = angleOffset + arc.sweepAngle;
      const arcAlpha = arcEnvelope * palette.arcMaxAlpha * arc.alphaScale;

      ctx.beginPath();
      ctx.arc(0, 0, radius, angleOffset, endAngle);
      ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, ${arcAlpha.toFixed(4)})`;
      ctx.lineWidth = arc.lineWidth;
      ctx.lineCap = 'round';
      ctx.stroke();

      const headX = Math.cos(endAngle) * radius;
      const headY = Math.sin(endAngle) * radius;
      ctx.beginPath();
      ctx.arc(headX, headY, arc.lineWidth * 1.35, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${hr}, ${hg}, ${hb}, ${Math.min(0.85, arcAlpha * 2.2).toFixed(4)})`;
      ctx.fill();
    }
    ctx.restore();
  }

  for (const particle of particles) {
    if (particle.alpha <= 0.008) continue;

    const [r, g, b] = palette.colors[particle.colorIndex];
    const alpha = Math.min(1, particle.alpha);
    const radius = Math.max(0.8, particle.size * particle.scale);

    if (particle.kind === 'mist') {
      const mistRadius = radius * 1.9;
      const mistGradient = ctx.createRadialGradient(
        particle.x,
        particle.y,
        0,
        particle.x,
        particle.y,
        mistRadius
      );
      mistGradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(4)})`);
      mistGradient.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.38).toFixed(4)})`);
      mistGradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = mistGradient;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, mistRadius, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    const vx = particle.x - particle.prevX;
    const vy = particle.y - particle.prevY;
    const speed = Math.hypot(vx, vy);
    if (speed > 0.55) {
      const trailLen = Math.min(36, speed * 2.25);
      const invSpeed = 1 / speed;
      const tailX = particle.x - vx * invSpeed * trailLen;
      const tailY = particle.y - vy * invSpeed * trailLen;
      const trailGrad = ctx.createLinearGradient(tailX, tailY, particle.x, particle.y);
      trailGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
      trailGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.52).toFixed(4)})`);
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(particle.x, particle.y);
      ctx.strokeStyle = trailGrad;
      ctx.lineWidth = Math.max(1, radius * 0.95);
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    if (particle.kind === 'spark') {
      drawStarSpark(
        ctx,
        particle.x,
        particle.y,
        radius * 1.65,
        particle.rotation,
        `rgba(${r}, ${g}, ${b}, ${(alpha * 0.92).toFixed(4)})`,
        `rgba(${hr}, ${hg}, ${hb}, ${(alpha * 0.96).toFixed(4)})`
      );
      continue;
    }

    const haloRadius = radius * 2.4;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, haloRadius, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(alpha * 0.24).toFixed(4)})`;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(particle.x, particle.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(alpha * 0.92).toFixed(4)})`;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(particle.x, particle.y, Math.max(0.6, radius * 0.46), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${hr}, ${hg}, ${hb}, ${(alpha * 0.9).toFixed(4)})`;
    ctx.fill();
  }

  ctx.restore();
}

function renderContentParticles(ctx: CanvasRenderingContext2D) {
  if (contentParticles.length === 0) return;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  for (const particle of contentParticles) {
    if (particle.alpha <= 0.005) continue;

    const halfWidth = Math.max(0.5, (particle.width * particle.scale) / 2);
    const halfHeight = Math.max(0.5, (particle.height * particle.scale) / 2);
    const cosine = Math.cos(particle.rotation);
    const sine = Math.sin(particle.rotation);
    const corners = [
      [-halfWidth, -halfHeight],
      [halfWidth, -halfHeight],
      [halfWidth, halfHeight],
      [-halfWidth, halfHeight],
    ] as const;

    ctx.globalAlpha = Math.min(1, particle.alpha * particle.baseAlpha);
    ctx.fillStyle = `rgb(${particle.red}, ${particle.green}, ${particle.blue})`;
    ctx.beginPath();
    corners.forEach(([x, y], index) => {
      const rotatedX = particle.x + x * cosine - y * sine;
      const rotatedY = particle.y + x * sine + y * cosine;
      if (index === 0) ctx.moveTo(rotatedX, rotatedY);
      else ctx.lineTo(rotatedX, rotatedY);
    });
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function tick(now: number) {
  if (activePhase === 'idle') {
    stopLoop(true);
    return;
  }

  const canvas = canvasRef.value;
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx || !focus) {
    stopLoop(false);
    return;
  }

  const duration = activePhase === 'entering' ? TASK_SWITCHER_ENTER_MS : TASK_SWITCHER_LEAVE_MS;
  const elapsed = Math.max(0, now - phaseStartTime);
  const progress = Math.min(1, elapsed / Math.max(duration, 1));

  stepTaskSwitcherParticles(particles, focus, activePhase, progress);
  stepTaskSwitcherContentParticles(contentParticles, activePhase, progress, focus);
  renderFrame(ctx, focus, activePhase, progress);
  renderContentParticles(ctx);

  if (progress >= 1) {
    const completedPhase = activePhase;
    activePhase = 'idle';
    contentParticles = [];
    if (completedPhase === 'entering') setContentSourcesHidden(false);
    stopLoop(true);
    return;
  }

  rafId = window.requestAnimationFrame(tick);
}

async function startPhase(nextPhase: TaskSwitcherParticlePhase) {
  const requestId = ++phaseRequestId;
  if (nextPhase === 'idle' || isReducedMotionPreferred()) {
    activePhase = 'idle';
    contentParticles = [];
    setContentSourcesHidden(false);
    stopLoop(true);
    return;
  }

  const wasEnteringMidFlight = activePhase === 'entering' && rafId !== 0;
  if (nextPhase === 'entering' || (nextPhase === 'leaving' && !wasEnteringMidFlight)) {
    const captured = await captureTaskSwitcherContent();
    if (requestId !== phaseRequestId) return;
    if (captured) contentSurface = captured;
    else if (nextPhase === 'entering') contentSurface = null;
  }
  if (requestId !== phaseRequestId || !canvasRef.value) return;

  if (nextPhase === 'entering') {
    ensureParticleField(true);
    contentParticles =
      contentSurface && focus ? createTaskSwitcherContentParticles(contentSurface, focus) : [];
    if (contentParticles.length > 0) {
      stepTaskSwitcherContentParticles(contentParticles, 'entering', 0, focus);
      setContentSourcesHidden(true);
    } else {
      setContentSourcesHidden(false);
    }
  } else {
    const modeChangedSinceSeed = seededMode !== props.mode;
    ensureParticleField(modeChangedSinceSeed || particles.length === 0);
    if (focus) {
      if (!wasEnteringMidFlight) {
        for (const particle of particles) {
          particle.hasPosition = false;
          particle.alpha = 0;
        }
        if (contentSurface) {
          contentParticles = createTaskSwitcherContentParticles(contentSurface, focus);
          stepTaskSwitcherContentParticles(contentParticles, 'entering', 1, focus);
        }
      }
      captureParticlesForLeave(particles, focus);
      captureTaskSwitcherContentLeaveState(contentParticles, focus);
    }
    if (contentParticles.length > 0) setContentSourcesHidden(true);
    else setContentSourcesHidden(false);
  }

  activePhase = nextPhase;
  phaseStartTime = performance.now();
  stopLoop(false);
  rafId = window.requestAnimationFrame(tick);
}
function handleResize() {
  if (!canvasRef.value) return;
  syncCanvasSize();
}

onMounted(() => {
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
  phaseRequestId += 1;
  setContentSourcesHidden(false);
  window.removeEventListener('resize', handleResize);
  stopLoop(false);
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
