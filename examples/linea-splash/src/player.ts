import { LineaPlayer } from 'linea';
import { screenOutput } from 'linea-display';
import {
  getFallbackSplashStartupProgress,
  getSplashLoadingStatus,
  SPLASH_EXIT_DURATION_MS,
} from '../../../desktop/src/windows/splash/animation';
import type { SplashStartupProgressPayload } from '../../../desktop/src/contracts/splash';
import { initial, readProject, sampleMedia, type Composition } from './project';

document.body.innerHTML = `
  <canvas aria-hidden="true"></canvas>
  <main>
    <p role="status"></p>
    <div class="progress">
      <progress max="100" value="0" aria-label="应用启动进度"></progress>
      <div><span></span><output></output></div>
    </div>
    <button hidden disabled>进入应用<span aria-hidden="true"> →</span></button>
  </main>`;
const api = window.splashApi;
const canvas = document.querySelector('canvas')!;
const progress = document.querySelector('progress')!;
const button = document.querySelector('button')!;
const message = document.querySelector('p')!;
const label = document.querySelector('.progress span')!;
const percent = document.querySelector('output')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const player = new LineaPlayer(document.createElement('canvas'));
const output = screenOutput(player.canvas, canvas);
const life = new AbortController();
const { signal } = life;
const start = performance.now();
let ready = false;
let entering = false;
let exiting = false;
let skipped = false;
let exitTimer: number | undefined;
let previewTimer: number | undefined;
const preview = !api && !new URL(location.href).searchParams.has('guyantoolsSplash');

function update(state: SplashStartupProgressPayload) {
  if (ready || signal.aborted || state.percent < progress.value) return;
  ready = state.ready;
  label.textContent = getSplashLoadingStatus(state);
  progress.value = state.percent;
  percent.textContent = state.percent + '%';
  if (ready) {
    progress.parentElement!.hidden = true;
    button.hidden = false;
    button.disabled = entering || exiting;
  }
}

function exit() {
  if (exiting) return;
  exiting = true;
  button.disabled = true;
  player.pause();
  document.body.classList.add('exiting');
  exitTimer = window.setTimeout(
    () => {
      if (api) api.notifyExitFinished();
      else if (preview) location.reload();
    },
    reduced.matches ? 0 : SPLASH_EXIT_DURATION_MS
  );
}

function enter() {
  if (!ready || entering || exiting) return;
  entering = true;
  button.disabled = true;
  if (api) api.enterApp();
  else if (preview) exit();
}

const stop = api?.onProgress(update);
const stopExit = api?.onStartExit(exit);
if (api) void api.getProgress().then(update).catch(console.error);
else if (preview) {
  const tick = () => {
    update(getFallbackSplashStartupProgress((performance.now() - start) / 2.4));
    if (!ready) previewTimer = window.setTimeout(tick, 60);
  };
  tick();
}
button.addEventListener('click', enter, { signal });

function showColor() {
  if (player.info) {
    player.pause();
    void player.seek(player.colorAt + player.duration * 0.04).catch(() => {
      message.textContent = '画面读取失败，仍可正常进入应用。';
    });
  }
}
window.addEventListener(
  'keydown',
  (event) => {
    if (event.repeat || !['Enter', ' ', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Escape' && !ready) {
      skipped = true;
      showColor();
    } else enter();
  },
  { signal }
);
reduced.addEventListener(
  'change',
  () => {
    if (reduced.matches) showColor();
  },
  { signal }
);

function size() {
  const aspect = player.canvas.width / player.canvas.height;
  const width = Math.min(innerWidth, innerHeight * aspect);
  output.resize(width, width / aspect);
}
window.addEventListener('resize', size, { signal });
window.addEventListener(
  'pagehide',
  () => {
    life.abort();
    stop?.();
    stopExit?.();
    clearTimeout(previewTimer);
    clearTimeout(exitTimer);
    player.destroy();
  },
  { once: true }
);

player.onframe = () => output.present();
player.onerror = () => {
  message.textContent = '视频暂时无法播放，仍可进入应用。';
};
// Let the window perform the fade on handoff. Slow startup must never leave a black final frame.
Object.assign(player, { externalFade: true });
async function play(project: Composition) {
  const source = project.media ?? (await sampleMedia(project.sample!, project.type));
  if (signal.aborted || exiting) return;
  player.configure(project.settings);
  await player.load(source, { type: project.type, start: project.start });
  if (signal.aborted || exiting) return;
  size();
  if (reduced.matches || skipped) showColor();
  else player.play(0);
}

void readProject()
  .then(play)
  .catch(async () => {
    if (signal.aborted || exiting) return;
    message.textContent = '当前作品无法读取，已改用示例。';
    try {
      await play({ ...initial(), sample: 'espejo', type: 'image' });
    } catch {
      message.textContent = '启动动画不可用，仍可正常进入应用。';
    }
  });
