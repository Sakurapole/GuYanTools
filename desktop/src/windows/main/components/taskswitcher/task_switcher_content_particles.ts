import type { TaskSwitcherParticlePhase, TaskSwitcherVortexFocus } from './task_switcher_particles';

export interface TaskSwitcherContentParticle {
  width: number;
  height: number;
  red: number;
  green: number;
  blue: number;
  baseAlpha: number;
  anchorX: number;
  anchorY: number;
  startX: number;
  startY: number;
  startRotation: number;
  spin: number;
  delay: number;
  x: number;
  y: number;
  rotation: number;
  scale: number;
  alpha: number;
  leaveStartX?: number;
  leaveStartY?: number;
  leaveStartRotation?: number;
  leaveEndX?: number;
  leaveEndY?: number;
  leaveEndRotation?: number;
  leaveStartAlpha?: number;
}

const PARTICLE_SOURCE_SELECTOR = '[data-task-switcher-particle-source]';
const PARTICLE_HIDDEN_ATTRIBUTE = 'data-task-switcher-particle-hidden';
const MAX_CONTENT_PARTICLES = 3600;
const MIN_CELL_SIZE = 4;
const MAX_CELL_SIZE = 48;

export function shouldIgnoreTaskSwitcherCaptureElement(element: Element): boolean {
  return element.tagName.toLowerCase() === 'canvas';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function easeOutCubic(value: number): number {
  return 1 - (1 - value) ** 3;
}

function easeInCubic(value: number): number {
  return value ** 3;
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function revealCapturedClone(clonedDocument: Document): void {
  const style = clonedDocument.createElement('style');
  style.textContent = `
    [${PARTICLE_HIDDEN_ATTRIBUTE}],
    ${PARTICLE_SOURCE_SELECTOR},
    .task-switcher__backdrop.is-open,
    .task-switcher__surface,
    .task-switcher__rail,
    .host-overlay-content {
      opacity: 1 !important;
      visibility: visible !important;
      transition: none !important;
    }
    [data-task-switcher-particle-source] *,
    .task-switcher__backdrop.is-open {
      transition: none !important;
    }
    .task-switcher__card {
      opacity: 1 !important;
      transform: none !important;
    }
    .host-overlay-content {
      transform: none !important;
      filter: none !important;
    }
  `;
  clonedDocument.head.append(style);

  clonedDocument.querySelectorAll(`[${PARTICLE_HIDDEN_ATTRIBUTE}]`).forEach((element) => {
    element.removeAttribute(PARTICLE_HIDDEN_ATTRIBUTE);
  });
  clonedDocument.querySelectorAll('.task-switcher__backdrop').forEach((element) => {
    element.classList.remove('is-closing');
    element.classList.add('is-open');
  });
  clonedDocument.querySelectorAll('.task-switcher__rail').forEach((element) => {
    element.classList.remove('is-closing');
    element.classList.add('is-open');
  });
  clonedDocument.querySelectorAll<HTMLElement>('.host-overlay-content').forEach((element) => {
    Array.from(element.classList)
      .filter((className) => className.startsWith('host-overlay-vortex-'))
      .forEach((className) => element.classList.remove(className));
  });
}
export async function captureTaskSwitcherContent(): Promise<HTMLCanvasElement | null> {
  const targets = Array.from(
    document.querySelectorAll<HTMLElement>(PARTICLE_SOURCE_SELECTOR)
  ).filter((target) => {
    const rect = target.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  });
  if (targets.length === 0) return null;

  const width = Math.max(1, Math.ceil(window.innerWidth || document.documentElement.clientWidth));
  const height = Math.max(
    1,
    Math.ceil(window.innerHeight || document.documentElement.clientHeight)
  );
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const context = surface.getContext('2d', { willReadFrequently: true });
  if (!context) return null;

  let html2canvasRenderer: typeof import('html2canvas-pro').default;
  try {
    html2canvasRenderer = (await import('html2canvas-pro')).default;
  } catch {
    return null;
  }
  let capturedTargets = 0;
  for (const target of targets) {
    const rect = target.getBoundingClientRect();
    try {
      const targetCanvas = await html2canvasRenderer(target, {
        backgroundColor: null,
        logging: false,
        scale: 1,
        useCORS: true,
        windowHeight: height,
        windowWidth: width,
        // The app contains unrelated drawing canvases. Cloning them makes html2canvas
        // read their backing stores on every switcher open and causes avoidable readback
        // warnings; the switcher itself is composed of DOM, SVG and image snapshots.
        ignoreElements: shouldIgnoreTaskSwitcherCaptureElement,
        onclone: revealCapturedClone,
      });
      context.drawImage(
        targetCanvas,
        0,
        0,
        targetCanvas.width,
        targetCanvas.height,
        rect.left,
        rect.top,
        rect.width,
        rect.height
      );
      capturedTargets += 1;
    } catch {
      // A single unsupported element should not block capturing the remaining surface.
    }
  }

  if (capturedTargets === 0) return null;
  try {
    context.getImageData(0, 0, 1, 1);
  } catch {
    return null;
  }
  return surface;
}

export function createTaskSwitcherContentParticles(
  surface: HTMLCanvasElement,
  focus: TaskSwitcherVortexFocus,
  seed = Date.now()
): TaskSwitcherContentParticle[] {
  const context = surface.getContext('2d', { willReadFrequently: true });
  if (!context || surface.width === 0 || surface.height === 0) return [];

  let pixels: ImageData;
  try {
    pixels = context.getImageData(0, 0, surface.width, surface.height);
  } catch {
    return [];
  }

  const cellSize = clamp(
    Math.ceil(Math.sqrt((surface.width * surface.height) / MAX_CONTENT_PARTICLES)),
    MIN_CELL_SIZE,
    MAX_CELL_SIZE
  );
  const random = createRandom(seed);
  const particles: TaskSwitcherContentParticle[] = [];

  for (let y = 0; y < surface.height; y += cellSize) {
    const height = Math.min(cellSize, surface.height - y);
    for (let x = 0; x < surface.width; x += cellSize) {
      const width = Math.min(cellSize, surface.width - x);
      let alphaSum = 0;
      let redSum = 0;
      let greenSum = 0;
      let blueSum = 0;

      for (let sampleY = 0; sampleY < height; sampleY += 1) {
        for (let sampleX = 0; sampleX < width; sampleX += 1) {
          const offset = ((y + sampleY) * surface.width + x + sampleX) * 4;
          const alpha = pixels.data[offset + 3] / 255;
          alphaSum += alpha;
          redSum += pixels.data[offset] * alpha;
          greenSum += pixels.data[offset + 1] * alpha;
          blueSum += pixels.data[offset + 2] * alpha;
        }
      }

      const sampleCount = width * height;
      const baseAlpha = alphaSum / sampleCount;
      if (baseAlpha < 0.035 || alphaSum === 0) continue;

      const anchorX = x + width / 2;
      const anchorY = y + height / 2;
      const targetAngle = Math.atan2(anchorY - focus.cy, anchorX - focus.cx);
      const startAngle = targetAngle + (random() - 0.5) * 0.8;
      const targetRadius = Math.hypot(anchorX - focus.cx, anchorY - focus.cy);
      const startRadius = Math.max(
        targetRadius + 100 + random() * 180,
        focus.maxRadius * (0.72 + random() * 0.5)
      );
      const spin = (1.4 + random() * 1.8) * Math.PI * (random() > 0.5 ? 1 : -1);
      const startX = focus.cx + Math.cos(startAngle) * startRadius;
      const startY = focus.cy + Math.sin(startAngle) * startRadius;

      particles.push({
        width,
        height,
        red: Math.round(redSum / alphaSum),
        green: Math.round(greenSum / alphaSum),
        blue: Math.round(blueSum / alphaSum),
        baseAlpha,
        anchorX,
        anchorY,
        startX,
        startY,
        startRotation: (random() - 0.5) * Math.PI * 2,
        spin,
        delay: random() * 0.18,
        x: startX,
        y: startY,
        rotation: 0,
        scale: 0.2,
        alpha: 0,
      });
    }
  }

  return particles;
}

export function captureTaskSwitcherContentLeaveState(
  particles: TaskSwitcherContentParticle[],
  focus: TaskSwitcherVortexFocus
): void {
  for (const particle of particles) {
    const angle = Math.atan2(particle.y - focus.cy, particle.x - focus.cx);
    const extraTurn = particle.spin * (0.35 + Math.random() * 0.2);
    const endRadius = Math.max(
      Math.hypot(particle.x - focus.cx, particle.y - focus.cy) + 120,
      focus.maxRadius * (1.15 + Math.random() * 0.65)
    );
    particle.leaveStartX = particle.x;
    particle.leaveStartY = particle.y;
    particle.leaveStartRotation = particle.rotation;
    particle.leaveEndX = focus.cx + Math.cos(angle + extraTurn) * endRadius;
    particle.leaveEndY = focus.cy + Math.sin(angle + extraTurn) * endRadius;
    particle.leaveEndRotation = particle.rotation + particle.spin * (0.7 + Math.random() * 0.5);
    particle.leaveStartAlpha = particle.alpha;
  }
}

export function stepTaskSwitcherContentParticles(
  particles: TaskSwitcherContentParticle[],
  phase: Exclude<TaskSwitcherParticlePhase, 'idle'>,
  progress: number,
  focus: TaskSwitcherVortexFocus
): void {
  const boundedProgress = clamp(progress, 0, 1);
  for (const particle of particles) {
    if (phase === 'entering') {
      const localProgress = clamp((boundedProgress - particle.delay) / (1 - particle.delay), 0, 1);
      const eased = easeOutCubic(localProgress);
      const remaining = 1 - eased;
      const orbit = particle.spin * remaining;
      const startOffsetX = particle.startX - focus.cx;
      const startOffsetY = particle.startY - focus.cy;
      const centerRadius = Math.hypot(startOffsetX, startOffsetY);
      const rotatedStartX = Math.cos(orbit) * startOffsetX - Math.sin(orbit) * startOffsetY;
      const rotatedStartY = Math.sin(orbit) * startOffsetX + Math.cos(orbit) * startOffsetY;
      const swirl = Math.sin(localProgress * Math.PI) * Math.min(centerRadius * 0.08, 110);
      const swirlAngle = Math.atan2(startOffsetY, startOffsetX) + Math.PI / 2;

      particle.x =
        focus.cx +
        rotatedStartX * remaining +
        (particle.anchorX - focus.cx) * eased +
        Math.cos(swirlAngle) * swirl;
      particle.y =
        focus.cy +
        rotatedStartY * remaining +
        (particle.anchorY - focus.cy) * eased +
        Math.sin(swirlAngle) * swirl;
      particle.rotation = particle.startRotation * remaining + particle.spin * remaining;
      particle.scale = 0.22 + eased * 0.78;
      particle.alpha = Math.min(1, 0.18 + eased * 1.2) * (localProgress === 0 ? 0.18 : 1);
      if (localProgress >= 1) {
        particle.x = particle.anchorX;
        particle.y = particle.anchorY;
        particle.rotation = 0;
        particle.scale = 1;
        particle.alpha = 1;
      }
      continue;
    }

    const localProgress = easeInCubic(boundedProgress);
    const startX = particle.leaveStartX ?? particle.anchorX;
    const startY = particle.leaveStartY ?? particle.anchorY;
    const endX = particle.leaveEndX ?? particle.startX;
    const endY = particle.leaveEndY ?? particle.startY;
    const startRotation = particle.leaveStartRotation ?? 0;
    const endRotation = particle.leaveEndRotation ?? particle.spin;
    const lateralWave = Math.sin(localProgress * Math.PI) * particle.spin * 8;

    particle.x = startX + (endX - startX) * localProgress + lateralWave;
    particle.y = startY + (endY - startY) * localProgress - lateralWave * 0.35;
    particle.rotation = startRotation + (endRotation - startRotation) * localProgress;
    particle.scale = 1 - localProgress * 0.72;
    particle.alpha = (particle.leaveStartAlpha ?? 1) * (1 - localProgress) ** 1.45;
  }
}
