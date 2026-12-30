import 'pixi.js/unsafe-eval';
import { Container, WebGLRenderer } from 'pixi.js';
import type { SplashStartupProgressPayload } from '../../../desktop/src/contracts/splash';
import {
  getFallbackSplashStartupProgress,
  getSplashLoadingStatus,
  SPLASH_EXIT_DURATION_MS,
} from '../../../desktop/src/windows/splash/animation';
import createScene from 'splash-scene';
import type { Frame } from './scene';

const api = window.splashApi;
const canvas = document.querySelector('canvas')!;
const enter = document.querySelector('button')!;
const loading = document.querySelector<HTMLElement>('.loading')!;
const label = document.querySelector<HTMLElement>('.stage')!;
const percent = document.querySelector<HTMLElement>('.percent')!;
const fill = document.querySelector<HTMLElement>('.fill')!;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const params = new URLSearchParams(location.search);
const preview = !api && !params.has('guyantoolsSplash');
const en = (params.get('lang') ?? (preview ? 'zh' : navigator.language)).startsWith('en');
const frame: Frame = { time: 0, aspect: 1, progress: 0, exit: 0, pointerX: 0, pointerY: 0 };
const start = performance.now();
const cleanup = new AbortController();
const { signal } = cleanup;
let ready = false;
let entering = false;
let exitStart: number | undefined;
let exitTimer: number | undefined;
let x = 0;
let y = 0;
let previewTimer: number | undefined;
let raf = 0;

document.documentElement.lang = en ? 'en' : 'zh-CN';
enter.querySelector('span')!.textContent = en ? 'Enter app' : '进入应用';
enter.title = en ? 'Click or press Enter / Space' : '点击或按 Enter / 空格进入';
loading.ariaLabel = en ? 'Startup progress' : '启动进度';

function update(payload: SplashStartupProgressPayload) {
  if (signal.aborted || ready || payload.percent < frame.progress * 100 - 0.001) return;
  ready = payload.ready;
  frame.progress = payload.percent / 100;
  loading.hidden = ready;
  enter.hidden = !ready;
  enter.disabled = !ready || entering;
  label.textContent = getSplashLoadingStatus(payload, { language: en ? 'en' : 'zh' });
  percent.textContent = payload.percent + '%';
  fill.style.transform = 'scaleX(' + frame.progress + ')';
  loading.ariaValueNow = String(payload.percent);
}

function startExit() {
  if (exitStart !== undefined) return;
  exitStart = performance.now();
  enter.disabled = true;
  document.body.classList.add('leaving');
  exitTimer = window.setTimeout(
    () => {
      if (api) api.notifyExitFinished();
      else if (preview) location.reload();
    },
    motion.matches ? 0 : SPLASH_EXIT_DURATION_MS
  );
}

function launch() {
  if (!ready || entering || exitStart !== undefined) return;
  entering = true;
  enter.disabled = true;
  if (api) api.enterApp();
  else if (preview) startExit();
}

// Register first. A slow progress snapshot must never rewind a newer event or gate rendering.
const unlisten = api?.onProgress(update);
const unlistenExit = api?.onStartExit(startExit);
if (api) {
  void api.getProgress().then(update).catch(console.error);
} else if (preview) {
  const tick = () => {
    update(getFallbackSplashStartupProgress((performance.now() - start) / 1.8));
    if (!ready) previewTimer = window.setTimeout(tick, 45);
  };
  tick();
}

enter.addEventListener('click', launch, { signal });
window.addEventListener(
  'keydown',
  (event) => {
    if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    launch();
  },
  { signal }
);
window.addEventListener(
  'pointermove',
  (event) => {
    x = event.clientX / innerWidth - 0.5;
    y = event.clientY / innerHeight - 0.5;
  },
  { signal }
);

const stage = new Container();
const renderer = new WebGLRenderer();
let initialized = false;

function destroyArt() {
  cancelAnimationFrame(raf);
  // Release the renderer's mesh bindings before releasing the textures shared by the scene.
  if (initialized) renderer.destroy();
  initialized = false;
  if (!stage.destroyed) stage.destroy({ children: true, texture: true, textureSource: true });
}

window.addEventListener(
  'pagehide',
  () => {
    cleanup.abort();
    unlisten?.();
    unlistenExit?.();
    clearTimeout(previewTimer);
    clearTimeout(exitTimer);
    destroyArt();
  },
  { once: true }
);

async function render() {
  await renderer.init({ canvas, width: 1, height: 1, antialias: false, backgroundAlpha: 0 });
  initialized = true;
  if (signal.aborted) return destroyArt();

  const animate = createScene(stage);
  let last = -Infinity;
  function draw(now: number) {
    frame.time = motion.matches ? 2 : (now - start) / 1000;
    frame.pointerX = motion.matches ? 0 : frame.pointerX + (x - frame.pointerX) * 0.07;
    frame.pointerY = motion.matches ? 0 : frame.pointerY + (y - frame.pointerY) * 0.07;
    if (exitStart !== undefined)
      frame.exit = Math.min(1, (now - exitStart) / SPLASH_EXIT_DURATION_MS);
    animate(frame);
    renderer.render(stage);
    last = now;
  }
  function loop(now: number) {
    if (now - last >= (ready && !entering ? 1000 / 30 - 1 : 1000 / 60 - 1)) draw(now);
    raf = requestAnimationFrame(loop);
  }
  function resize() {
    const w = Math.max(1, innerWidth);
    const h = Math.max(1, innerHeight);
    const scale = Math.min(devicePixelRatio, Math.sqrt(2100000 / (w * h)));
    frame.aspect = w / h;
    renderer.resize(w, h, scale);
    stage.scale.set(Math.max(w / 1600, h / 900));
    stage.position.set((w - 1600 * stage.scale.x) / 2, (h - 900 * stage.scale.y) / 2);
    cancelAnimationFrame(raf);
    draw(performance.now());
    if (!motion.matches) raf = requestAnimationFrame(loop);
  }
  resize();
  canvas.classList.add('painted');
  canvas.addEventListener(
    'webglcontextlost',
    () => {
      canvas.classList.remove('painted');
      cancelAnimationFrame(raf);
    },
    { signal }
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      resize();
      canvas.classList.add('painted');
    },
    { signal }
  );
  window.addEventListener('resize', resize, { signal });
  motion.addEventListener('change', resize, { signal });
}

// The DOM handoff stays usable even if GPU acceleration is unavailable during startup.
void render().catch((error) => {
  destroyArt();
  console.warn('PixiJS splash fallback', error);
});
