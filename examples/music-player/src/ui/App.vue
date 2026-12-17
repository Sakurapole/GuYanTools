<script lang="ts" setup>
import { formatTime } from './library';
import Icon from './Icon.vue';
import { usePlayer } from './usePlayer';

const {
  current, playing, elapsed, duration, volume, muted, shuffle, repeatOne, favorites,
  onlyFavorites, visibleTracks, error, storageError, toggleFavorite, toggle, step, seek,
  widget, available, seekable, progressRate, adjustVolume, toggleMute, flip,
} = usePlayer();

function onKey(event: KeyboardEvent) {
  if (event.key === ' ' && available.value) return toggle();
}
</script>

<template>
  <main class="surface" tabindex="0" data-action-key="keyboard-toggle" @keydown="onKey">
    <div class="player" :data-theme="widget.theme">
      <header class="masthead">
        <h1><Icon name="wave" />潮汐音乐</h1>
        <div class="volume" @keydown.stop>
          <button data-action-key="mute" :disabled="!available" :aria-label="muted || !volume ? '取消静音' : '静音'" @click="toggleMute">
            <Icon :name="muted || !volume ? 'mute' : 'volume'" />
          </button>
          <input data-action-key="volume" :disabled="!available" :value="volume" min="0" max="100" type="range" aria-label="音量" :style="{ '--fill': `${volume}%` }"
            :aria-valuetext="`${volume}%`" @input="adjustVolume" @change="adjustVolume" />
        </div>
      </header>
      <div class="deck">
        <section class="now" aria-label="当前曲目">
          <div class="sleeve" :class="{ spinning: playing }">
            <div class="disc"><img :src="current.cover" alt="" /></div>
            <img class="cover" :src="current.cover" alt="" />
          </div>
          <div class="metadata" aria-live="polite">
            <h2>{{ current.title }}</h2>
            <p>潮汐录音室 <span>·</span> {{ current.genre }}</p>
          </div>
          <div class="timeline" @keydown.stop>
            <time class="time">{{ formatTime(elapsed) }}</time>
            <input type="range" data-action-key="seek" aria-label="播放进度" :progressRate="progressRate" :max="duration" :value="elapsed" step="0.1" :disabled="!seekable"
              :style="{ '--fill': `${duration ? elapsed / duration * 100 : 0}%` }" :aria-valuetext="formatTime(elapsed)" @input="seek" @change="seek" />
            <time class="time">{{ formatTime(duration || current.seconds) }}</time>
          </div>
          <div class="controls" @keydown.stop>
            <button data-action-key="shuffle" aria-label="随机播放" title="随机播放" :aria-pressed="shuffle" @click="flip('shuffle')"><Icon name="shuffle" /></button>
            <button data-action-key="previous" :disabled="!available" aria-label="上一首" class="skip" @click="step(-1)"><Icon name="previous" /></button>
            <button data-action-key="toggle" :disabled="!available" :aria-label="playing ? '暂停' : '播放'" class="play" @click="toggle()">
              <Icon :name="playing ? 'pause' : 'play'" />
            </button>
            <button data-action-key="next" :disabled="!available" aria-label="下一首" class="skip" @click="step(1)"><Icon name="next" /></button>
            <button data-action-key="repeat-one" aria-label="单曲循环" title="单曲循环" :aria-pressed="repeatOne" @click="flip('repeatOne')">
              <Icon name="repeat" />
            </button>
          </div>
          <p v-if="error" role="alert">{{ error }}</p>
        </section>
        <section class="queue" @keydown.stop>
          <header class="queue-head">
            <h2>{{ onlyFavorites ? '我的收藏' : '播放列表' }} <small>{{ visibleTracks.length }} 首</small></h2>
            <button class="filter" data-action-key="filter" :aria-pressed="onlyFavorites" @click="flip('onlyFavorites')">
              {{ onlyFavorites ? '查看全部' : '只看收藏' }}
            </button>
          </header>
          <ol v-if="visibleTracks.length">
            <li v-for="(track, index) in visibleTracks" :key="track.id" :class="{ selected: track === current }">
              <button class="song" :data-action-key="'track-' + track.id" :disabled="!available" :aria-current="track === current ? 'true' : undefined" @click="toggle(track)">
                <span class="number">
                  <Icon v-if="track === current" :name="playing ? 'wave' : 'play'" />
                  <template v-else>{{ String(index + 1).padStart(2, '0') }}</template>
                </span>
                <img :src="track.cover" alt="" />
                <span class="detail"><strong>{{ track.title }}</strong>{{ track.genre }}</span>
                <span class="time">{{ formatTime(track.seconds) }}</span>
              </button>
              <button class="like" :data-action-key="'favorite-' + track.id" :aria-label="`收藏${track.title}`" :aria-pressed="favorites.includes(track.id)"
                @click="toggleFavorite(track.id)"><Icon name="heart" :filled="favorites.includes(track.id)" /></button>
            </li>
          </ol>
          <div v-else class="empty">
            <Icon name="heart" />
            <p>还没有收藏，点击歌曲旁的爱心即可添加。</p>
            <button class="filter" data-action-key="show-all" @click="flip('onlyFavorites')">返回播放列表</button>
          </div>
          <p v-if="storageError" role="status">偏好设置暂时无法保存，仍可继续播放。</p>
        </section>
      </div>
    </div>
  </main>
</template>
