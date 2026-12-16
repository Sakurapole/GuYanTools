import type { TaskSwitcherMode } from './task_switcher_mode';

export type TaskSwitcherParticlePhase = 'entering' | 'leaving' | 'idle';
export type TaskSwitcherParticleKind = 'orb' | 'spark' | 'mist';
export type RgbTuple = readonly [number, number, number];

export interface TaskSwitcherParticlePalette {
  compositeMode: GlobalCompositeOperation;
  colors: readonly [RgbTuple, RgbTuple, RgbTuple, RgbTuple];
  coreHighlight: RgbTuple;
  arcRgb: RgbTuple;
  arcMaxAlpha: number;
  glowCoreAlpha: number;
}

export interface TaskSwitcherVortexFocus {
  width: number;
  height: number;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  aspectY: number;
  maxRadius: number;
  triggerX: number;
  triggerY: number;
}

export interface TaskSwitcherOrbitalArc {
  radiusFactor: number;
  startAngle: number;
  sweepAngle: number;
  angularVelocity: number;
  lineWidth: number;
  alphaScale: number;
}

export interface TaskSwitcherParticle {
  index: number;
  kind: TaskSwitcherParticleKind;
  colorIndex: 0 | 1 | 2 | 3;
  size: number;
  peakAlpha: number;
  anchorX: number;
  anchorY: number;
  anchorRadius: number;
  baseAngle: number;
  fromTrigger: boolean;
  enterStartRadius: number;
  enterSweep: number;
  leaveEndRadius: number;
  leaveSweep: number;
  delay: number;
  durationSpan: number;
  flutterAmp: number;
  flutterFreq: number;
  flutterPhase: number;
  spinStart: number;
  spinDelta: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  alpha: number;
  scale: number;
  rotation: number;
  hasPosition: boolean;
  leaveOriginX?: number;
  leaveOriginY?: number;
  leaveOriginRadius?: number;
  leaveOriginAngle?: number;
}

const DARK_PALETTE: TaskSwitcherParticlePalette = {
  compositeMode: 'lighter',
  colors: [
    [102, 204, 255],
    [63, 143, 202],
    [172, 232, 255],
    [122, 178, 255],
  ],
  coreHighlight: [236, 250, 255],
  arcRgb: [102, 204, 255],
  arcMaxAlpha: 0.22,
  glowCoreAlpha: 0.16,
};

const LIGHT_PALETTE: TaskSwitcherParticlePalette = {
  compositeMode: 'source-over',
  colors: [
    [42, 134, 214],
    [79, 144, 225],
    [24, 172, 232],
    [92, 132, 224],
  ],
  coreHighlight: [255, 255, 255],
  arcRgb: [56, 142, 218],
  arcMaxAlpha: 0.2,
  glowCoreAlpha: 0.13,
};

export const TASK_SWITCHER_ORBITAL_ARCS: readonly TaskSwitcherOrbitalArc[] = [
  {
    radiusFactor: 0.34,
    startAngle: -0.45,
    sweepAngle: Math.PI * 0.72,
    angularVelocity: Math.PI * 2.1,
    lineWidth: 1.35,
    alphaScale: 1,
  },
  {
    radiusFactor: 0.56,
    startAngle: Math.PI * 0.62,
    sweepAngle: Math.PI * 0.58,
    angularVelocity: -Math.PI * 1.65,
    lineWidth: 1.15,
    alphaScale: 0.78,
  },
  {
    radiusFactor: 0.78,
    startAngle: Math.PI * 1.28,
    sweepAngle: Math.PI * 0.46,
    angularVelocity: Math.PI * 1.4,
    lineWidth: 1,
    alphaScale: 0.58,
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function resolveTaskSwitcherParticlePalette(
  theme: string | null | undefined
): TaskSwitcherParticlePalette {
  if (theme === 'light') return LIGHT_PALETTE;
  if (theme === 'dark') return DARK_PALETTE;
  if (typeof document !== 'undefined') {
    if (
      document.documentElement.classList.contains('light') ||
      document.body?.classList.contains('light')
    ) {
      return LIGHT_PALETTE;
    }
  }
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: light)').matches
  ) {
    return LIGHT_PALETTE;
  }
  return DARK_PALETTE;
}

export function getTaskSwitcherVortexFocus(
  width: number,
  height: number,
  mode: TaskSwitcherMode
): TaskSwitcherVortexFocus {
  const w = Math.max(320, width);
  const h = Math.max(240, height);
  const triggerX = Math.max(w - 168, w * 0.72);
  const triggerY = 24;

  if (mode === 'stage-manager') {
    const railWidth = Math.min(340, Math.max(220, w - 24));
    const railHeight = Math.max(160, h - 64);
    const cx = w - 12 - railWidth * 0.5;
    const cy = 52 + railHeight * 0.48;
    const rx = railWidth * 0.54;
    const ry = railHeight * 0.46;
    const aspectY = clamp(ry / Math.max(rx, 1), 0.75, 1.85);
    const maxRadius = Math.hypot(railWidth * 0.96, railHeight * 0.62);
    return { width: w, height: h, cx, cy, rx, ry, aspectY, maxRadius, triggerX, triggerY };
  }

  if (mode === 'horizontal') {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rx = w * 0.43;
    const ry = h * 0.27;
    const aspectY = clamp(ry / Math.max(rx, 1), 0.48, 1.15);
    const maxRadius = Math.hypot(w * 0.56, h * 0.48);
    return { width: w, height: h, cx, cy, rx, ry, aspectY, maxRadius, triggerX, triggerY };
  }

  const cx = w * 0.5;
  const cy = h * 0.49;
  const rx = w * 0.4;
  const ry = h * 0.35;
  const aspectY = clamp(ry / Math.max(rx, 1), 0.56, 1.25);
  const maxRadius = Math.hypot(w * 0.56, h * 0.52);
  return { width: w, height: h, cx, cy, rx, ry, aspectY, maxRadius, triggerX, triggerY };
}

export function getTaskSwitcherParticleCount(
  width: number,
  height: number,
  mode: TaskSwitcherMode
): number {
  const areaScale = Math.sqrt((Math.max(320, width) * Math.max(240, height)) / (1280 * 800));
  const baseCount = mode === 'stage-manager' ? 76 : 98;
  return Math.round(clamp(baseCount * areaScale, 64, 116));
}

function computeAnchorPoint(
  index: number,
  total: number,
  focus: TaskSwitcherVortexFocus,
  mode: TaskSwitcherMode,
  rand: () => number
): { x: number; y: number } {
  const goldenAngle = index * 2.399963229728653;
  const normalizedRank = (index + 0.5) / Math.max(total, 1);

  if (mode === 'stage-manager') {
    const railHalfW = Math.min(160, focus.rx * 0.88);
    const top = 66;
    const bottom = Math.max(top + 120, focus.height - 24);
    const laneX = Math.sin(goldenAngle) * railHalfW * (0.35 + 0.65 * rand());
    const laneY = lerp(top, bottom, clamp(normalizedRank + (rand() - 0.5) * 0.14, 0, 1));
    return {
      x: clamp(focus.cx + laneX, focus.width - railHalfW * 2 - 28, focus.width - 14),
      y: laneY,
    };
  }

  if (mode === 'horizontal') {
    const padX = Math.min(56, focus.width * 0.06);
    const spanX = Math.max(180, focus.width - padX * 2);
    const bandHalfH = Math.max(76, focus.ry * 0.86);
    const x = padX + spanX * clamp(normalizedRank + (rand() - 0.5) * 0.12, 0.02, 0.98);
    const y = focus.cy + Math.sin(goldenAngle) * bandHalfH * (0.25 + 0.75 * rand());
    return { x, y };
  }

  const radial = Math.sqrt(normalizedRank) * (0.2 + 0.8 * (0.55 + 0.45 * rand()));
  const x = focus.cx + Math.cos(goldenAngle) * focus.rx * radial;
  const y = focus.cy + Math.sin(goldenAngle) * focus.ry * radial;
  return {
    x: clamp(x, 32, focus.width - 32),
    y: clamp(y, 44, focus.height - 28),
  };
}

export function createTaskSwitcherParticles(
  width: number,
  height: number,
  mode: TaskSwitcherMode,
  seed = Date.now()
): TaskSwitcherParticle[] {
  const focus = getTaskSwitcherVortexFocus(width, height, mode);
  const count = getTaskSwitcherParticleCount(width, height, mode);
  const rand = createSeededRandom(seed);
  const particles: TaskSwitcherParticle[] = [];

  for (let index = 0; index < count; index += 1) {
    const kindRoll = rand();
    const kind: TaskSwitcherParticleKind =
      kindRoll < 0.62 ? 'orb' : kindRoll < 0.88 ? 'spark' : 'mist';
    const colorIndex = (index % 4) as 0 | 1 | 2 | 3;
    const anchor = computeAnchorPoint(index, count, focus, mode, rand);
    const dx = anchor.x - focus.cx;
    const dy = (anchor.y - focus.cy) / Math.max(focus.aspectY, 0.25);
    const anchorRadius = Math.hypot(dx, dy);
    const baseAngle =
      anchorRadius > 2 ? Math.atan2(dy, dx) : (index * 2.399963229728653) % (Math.PI * 2);

    const fromTrigger = index % 5 === 0;
    const delay = clamp((index / count) * 0.16 + rand() * 0.08, 0, 0.24);
    const durationSpan = clamp(0.74 + rand() * 0.18, 0.72, 1 - delay);

    const size =
      kind === 'mist'
        ? lerp(5.6, 9.8, rand())
        : kind === 'spark'
          ? lerp(2.5, 4.7, rand())
          : lerp(1.6, 3.7, rand());

    const peakAlpha =
      kind === 'mist'
        ? lerp(0.18, 0.3, rand())
        : kind === 'spark'
          ? lerp(0.76, 0.98, rand())
          : lerp(0.64, 0.92, rand());

    const enterStartRadius = focus.maxRadius * lerp(0.46, 1.12, rand());
    const enterSweep = Math.PI * lerp(1.35, 2.5, rand());
    const leaveEndRadius = focus.maxRadius * lerp(0.5, 1.16, rand());
    const leaveSweep = Math.PI * lerp(1.18, 2.22, rand());
    const spinDirection = rand() < 0.5 ? -1 : 1;

    particles.push({
      index,
      kind,
      colorIndex,
      size,
      peakAlpha,
      anchorX: anchor.x,
      anchorY: anchor.y,
      anchorRadius,
      baseAngle,
      fromTrigger,
      enterStartRadius,
      enterSweep,
      leaveEndRadius,
      leaveSweep,
      delay,
      durationSpan,
      flutterAmp: lerp(6, 22, rand()),
      flutterFreq: Math.PI * lerp(2, 4.4, rand()),
      flutterPhase: rand() * Math.PI * 2,
      spinStart: rand() * Math.PI * 2,
      spinDelta: spinDirection * Math.PI * lerp(2.2, 4.2, rand()),
      x: anchor.x,
      y: anchor.y,
      prevX: anchor.x,
      prevY: anchor.y,
      alpha: 0,
      scale: 1,
      rotation: 0,
      hasPosition: false,
    });
  }

  return particles;
}

export function captureParticlesForLeave(
  particles: TaskSwitcherParticle[],
  focus: TaskSwitcherVortexFocus
): void {
  for (const particle of particles) {
    const useLive = particle.hasPosition && particle.alpha > 0.02;
    const originX = useLive ? particle.x : particle.anchorX;
    const originY = useLive ? particle.y : particle.anchorY;
    const dx = originX - focus.cx;
    const dy = (originY - focus.cy) / Math.max(focus.aspectY, 0.25);
    const radius = Math.hypot(dx, dy);

    particle.leaveOriginX = originX;
    particle.leaveOriginY = originY;
    particle.leaveOriginRadius = radius;
    particle.leaveOriginAngle = radius > 2 ? Math.atan2(dy, dx) : particle.baseAngle;
    particle.prevX = originX;
    particle.prevY = originY;
    particle.x = originX;
    particle.y = originY;
    particle.hasPosition = true;
  }
}

export function stepTaskSwitcherParticles(
  particles: TaskSwitcherParticle[],
  focus: TaskSwitcherVortexFocus,
  phase: Exclude<TaskSwitcherParticlePhase, 'idle'>,
  globalProgress: number
): void {
  const progress = clamp(globalProgress, 0, 1);

  for (const particle of particles) {
    if (phase === 'entering') {
      const rawT = clamp((progress - particle.delay) / Math.max(particle.durationSpan, 0.1), 0, 1);
      if (rawT <= 0) {
        particle.alpha = 0;
        particle.hasPosition = false;
        continue;
      }

      const eased = 1 - Math.pow(1 - rawT, 3.3);
      const theta = particle.baseAngle - particle.enterSweep * Math.pow(1 - eased, 1.15);
      const radius = lerp(particle.enterStartRadius, particle.anchorRadius, eased);
      let spiralX = focus.cx + Math.cos(theta) * radius;
      let spiralY = focus.cy + Math.sin(theta) * radius * focus.aspectY;

      if (particle.fromTrigger) {
        const triggerRelease = smoothstep(0, 0.46, eased);
        spiralX = lerp(focus.triggerX, spiralX, triggerRelease);
        spiralY = lerp(focus.triggerY, spiralY, triggerRelease);
      }

      const anchorBlend = eased * eased;
      const baseX = lerp(spiralX, particle.anchorX, anchorBlend);
      const baseY = lerp(spiralY, particle.anchorY, anchorBlend);

      const flutter =
        particle.flutterAmp *
        (1 - eased) *
        Math.sin(rawT * particle.flutterFreq + particle.flutterPhase);
      const nextX = baseX - Math.sin(theta) * flutter;
      const nextY = baseY + Math.cos(theta) * flutter;

      const fadeIn = smoothstep(0, 0.14, rawT);
      const fadeOut = 1 - smoothstep(0.72, 1, rawT);
      const twinkle = 0.82 + 0.18 * Math.sin(rawT * 11 + particle.flutterPhase);

      particle.prevX = particle.hasPosition ? particle.x : nextX;
      particle.prevY = particle.hasPosition ? particle.y : nextY;
      particle.x = nextX;
      particle.y = nextY;
      particle.hasPosition = true;
      particle.alpha = particle.peakAlpha * fadeIn * fadeOut * twinkle;
      particle.scale = lerp(0.72, 1.14, Math.sin(rawT * Math.PI));
      particle.rotation = particle.spinStart + particle.spinDelta * eased;
      continue;
    }

    const leaveDelay = particle.delay * 0.52;
    const leaveSpan = Math.max(0.25, 1 - leaveDelay);
    const rawT = clamp((progress - leaveDelay) / leaveSpan, 0, 1);

    const originX = particle.leaveOriginX ?? particle.anchorX;
    const originY = particle.leaveOriginY ?? particle.anchorY;
    const originRadius = particle.leaveOriginRadius ?? particle.anchorRadius;
    const originAngle = particle.leaveOriginAngle ?? particle.baseAngle;

    if (rawT <= 0) {
      particle.prevX = originX;
      particle.prevY = originY;
      particle.x = originX;
      particle.y = originY;
      particle.hasPosition = true;
      particle.alpha = 0;
      continue;
    }

    const rotProgress = 1 - Math.pow(1 - rawT, 2.05);
    const radProgress = Math.pow(rawT, 1.26);
    const theta = originAngle + particle.leaveSweep * rotProgress;
    const radius = originRadius + particle.leaveEndRadius * radProgress;

    const spiralX = focus.cx + Math.cos(theta) * radius;
    const spiralY = focus.cy + Math.sin(theta) * radius * focus.aspectY;
    const originSpiralX = focus.cx + Math.cos(originAngle) * originRadius;
    const originSpiralY = focus.cy + Math.sin(originAngle) * originRadius * focus.aspectY;
    const handoff = smoothstep(0, 0.22, rawT);

    const baseX = spiralX + (originX - originSpiralX) * (1 - handoff);
    const baseY = spiralY + (originY - originSpiralY) * (1 - handoff);

    const flutter =
      particle.flutterAmp *
      Math.sin(rawT * Math.PI) *
      Math.sin(rawT * particle.flutterFreq + particle.flutterPhase);
    const nextX = baseX - Math.sin(theta) * flutter;
    const nextY = baseY + Math.cos(theta) * flutter;

    const ignite = smoothstep(0, 0.1, rawT);
    const dissolve = Math.pow(1 - rawT, 1.45);
    const twinkle = 0.82 + 0.18 * Math.sin(rawT * 10 + particle.flutterPhase);

    particle.prevX = particle.hasPosition ? particle.x : originX;
    particle.prevY = particle.hasPosition ? particle.y : originY;
    particle.x = nextX;
    particle.y = nextY;
    particle.hasPosition = true;
    particle.alpha = particle.peakAlpha * ignite * dissolve * twinkle;
    particle.scale = lerp(1.08, 0.42, rawT);
    particle.rotation = particle.spinStart + particle.spinDelta * rotProgress;
  }
}

export function getVortexArcEnvelope(
  phase: Exclude<TaskSwitcherParticlePhase, 'idle'>,
  globalProgress: number
): number {
  const p = clamp(globalProgress, 0, 1);
  if (phase === 'entering') {
    return smoothstep(0.02, 0.22, p) * (1 - smoothstep(0.58, 0.94, p));
  }
  return smoothstep(0, 0.12, p) * (1 - smoothstep(0.45, 0.92, p));
}
