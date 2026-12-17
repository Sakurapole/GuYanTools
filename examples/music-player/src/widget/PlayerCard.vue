<script setup lang="ts">
import { computed } from 'vue';
import Icon from '../ui/Icon.vue';
import { formatTime } from '../ui/library';
import { usePlayer } from '../ui/usePlayer';

const {
  current, playing, volume, muted, elapsed, duration, progressRate, error, storageError,
  favorites, toggleFavorite, toggle, step, seek, adjustVolume, toggleMute, available, seekable,
} = usePlayer();
const liked = computed(() => favorites.value.includes(current.value.id));
const length = computed(() => duration.value || current.value.seconds);
</script>

<template>
  <div class="player-card" :data-restorable="!playing" :data-update-mode="playing ? 'live' : 'static'">
    <main class="record" aria-label="潮汐音乐">
      <img class="wash" :src="current.cover" alt="" />
      <img class="sleeve" :src="current.cover" alt="" />
      <div class="metadata">
        <div class="label"><Icon name="wave" />潮汐音乐</div>
        <h1 aria-live="polite">{{ current.title }}</h1>
        <p :class="{ warning: error || storageError }" role="status" :title="error">
          {{ error || (storageError ? '偏好未保存' : current.genre) }}
        </p>
      </div>
      <button
        class="like"
        :data-action-key="'favorite-' + current.id"
        :aria-pressed="liked"
        :aria-label="liked ? '取消收藏' : '收藏'"
        @click="toggleFavorite(current.id)"
      >
        <Icon name="heart" :filled="liked" />
      </button>
      <div class="timeline">
        <time>{{ formatTime(elapsed) }}</time>
        <input
          type="range"
          data-action-key="seek"
          aria-label="播放进度"
          min="0"
          :max="length"
          step="0.1"
          :value="elapsed"
          :progressRate="progressRate"
          :aria-valuetext="formatTime(elapsed)"
          :disabled="!seekable"
          :style="'--fill:' + (elapsed / length) * 100 + '%'"
          @input="seek" @change="seek"
        />
        <time>{{ formatTime(length) }}</time>
      </div>
      <div class="transport">
        <button data-action-key="previous" :disabled="!available" aria-label="上一首" @click="step(-1)">
          <Icon name="previous" />
        </button>
        <button
          class="play" data-action-key="toggle" :disabled="!available"
          :aria-label="playing ? '暂停' : '播放'"
          @click="toggle()"
        >
          <Icon :name="playing ? 'pause' : 'play'" />
        </button>
        <button data-action-key="next" :disabled="!available" aria-label="下一首" @click="step(1)"><Icon name="next" /></button>
      </div>
      <div class="volume">
        <button
          data-action-key="mute" :disabled="!available"
          :aria-label="muted || !volume ? '取消静音' : '静音'"
          @click="toggleMute"
        >
          <Icon :name="muted || !volume ? 'mute' : 'volume'" />
        </button>
        <input
          data-action-key="volume" :disabled="!available"
          :value="volume"
          min="0"
          max="100"
          type="range"
          aria-label="音量"
          :aria-valuetext="volume + '%'"
          :style="'--fill:' + (muted ? 0 : volume) + '%'"
          @input="adjustVolume" @change="adjustVolume"
        />
      </div>
    </main>
  </div>
</template>
