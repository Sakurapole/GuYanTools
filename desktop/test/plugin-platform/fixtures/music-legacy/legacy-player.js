const titles = {
  sunset: '落日航线', forest: '雾林漫步', blue: '玻璃海',
  night: '夜行电台', amber: '橘色信笺', hills: '远山来风',
};
const select = (selector) => document.querySelector(selector);
const play = select('.play');
const like = select('.like');
const seek = select('.timeline input');
const mute = select('.volume button');
const volume = select('.volume input');
const status = select('[role=status]');
let timer;
let closed = false;
let pending = Promise.resolve();

function render(state) {
  select('.metadata h1').textContent = titles[state.track] ?? state.track;
  play.disabled = false;
  play.ariaLabel = play.textContent = state.playing ? '暂停' : '播放';
  seek.disabled = !state.duration;
  seek.max = state.duration;
  seek.value = state.elapsed;
  volume.value = state.volume;
  mute.ariaLabel = mute.textContent = state.muted ? '取消静音' : '静音';
  mute.onclick = () => send('muted', !state.muted);
  const liked = state.favorites.includes(state.track);
  like.setAttribute('aria-pressed', String(liked));
  like.textContent = liked ? '取消收藏' : '收藏';
  like.onclick = () => send('favorite', state.track);
  status.textContent = state.error;
}

// The legacy browser card has no Remote UI subscription. Serialize reads and clicks.
function send(action, value) {
  clearTimeout(timer);
  pending = pending.then(async () => {
    if (closed) return;
    try {
      const { accepted, result } = await window.pluginAPI.commands.execute(
        'guyantools.music-player.control', { action, value }
      );
      if (!accepted || !result) throw new Error('Music Worker unavailable');
      if (!closed) render(result);
    } catch (error) {
      status.textContent = String(error);
    }
    if (!closed) {
      clearTimeout(timer);
      timer = setTimeout(() => send('state'), 400);
    }
  });
}

play.onclick = () => send('toggle');
select('.transport button:first-child').onclick = () => send('step', -1);
select('.transport button:last-child').onclick = () => send('step', 1);
seek.oninput = () => send('seek', seek.valueAsNumber);
volume.oninput = () => send('volume', volume.valueAsNumber);
window.addEventListener('pagehide', () => {
  closed = true;
  clearTimeout(timer);
}, { once: true });
send('state');
