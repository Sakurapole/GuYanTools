<script lang="ts" setup>
const paths = {
  comment:
    'M20 13a5 5 0 0 1-5 5h-4l-6 3v-4a5 5 0 0 1-2-4V8a5 5 0 0 1 5-5h7a5 5 0 0 1 5 5v5Zm-12-5h7m-7 4h4',
  praise: 'M7 10v11H3V10h4Zm0 0 5-7c1-1 3-1 3 1l-1 5h5a2 2 0 0 1 2 2l-2 8a2 2 0 0 1-2 2H7',
  library: 'M4 4v16m5-16v16m4-15 6 15m-3-16 6 15',
  heart: 'M12 20 4 12a5.2 5.2 0 0 1 8-7 5.2 5.2 0 0 1 8 7Z',
  liked: 'M12 20 4 12a5.2 5.2 0 0 1 8-7 5.2 5.2 0 0 1 8 7Z',
  back: 'm15 5-7 7 7 7',
  arrowRight: 'M5 12h14m-6-6 6 6-6 6',
  history: 'M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v6l3 2',
  heartbeat: 'M3 11C-.5 4 7 1 12 6c5-5 12.5-2 9 5M5 15l7 6 7-6M2 12h6l2-3 3 7 2-4h7',
  daily:
    'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M10 14v3m4-3v3',
  edit: 'M13 5H5v15h15v-8M9 15l1-4L19 2l3 3-9 9Z',
  save: 'M5 3h12l3 3v15H4V3Zm3 0v6h8V3M8 20v-6h8v6',
  remove: 'M4 6h16M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7',
  filter: 'M3 6h18M6 12h12M9 18h6',
  sort: 'M7 20V4L3 8m4-4 4 4m6-4v16l4-4m-4 4-4-4',
  tag: 'M4 9h16M4 15h16M10 4 7 20m10-16-3 16',
  grid: 'M4 4h7v7H4ZM13 4h7v7h-7ZM4 13h7v7H4ZM13 13h7v7h-7Z',
  wallGrid: 'M3 3h8v8H3ZM13 3h8v5h-8ZM13 10h8v11h-8ZM3 13h8v8H3Z',
  addList: 'M3 6h14M3 12h10M3 18h7m7-4v8m-4-4h8',
  wave: 'M3 10v5M8 6v13m5-16v18m5-15v12m4-8v4',
  up: 'm5 15 7-7 7 7',
  down: 'm5 9 7 7 7-7',
  more: 'M5 12h.1M12 12h.1M19 12h.1',
  play: 'M7 4 20 12 7 20Z',
  pause: 'M8 5v14M16 5v14',
  next: 'M5 5 15 12 5 19ZM19 5v14',
  previous: 'M19 5 9 12 19 19ZM5 5v14',
  volume: 'M3 9h4l5-4v14l-5-4H3ZM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
  mute: 'M3 9h4l5-4v14l-5-4H3ZM16 10l5 5m0-5-5 5',
  queue: 'M3 6h17M3 12h10M3 18h10M17 11l5 4-5 4Z',
  repeat: 'M4 10V8a3 3 0 0 1 3-3h12l-3-3m3 3-3 3M20 14v2a3 3 0 0 1-3 3H5l3 3m-3-3 3-3',
  shuffle: 'M3 6h2c5 0 8 12 13 12h3l-3-3m3 3-3 3M3 18h2c2 0 3-1 5-4m4-5c2-3 3-3 5-3h2l-3-3m3 3-3 3',
  search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM16 16l5 5',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  expand: 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
  collapse: 'M4 10h6V4m4 0v6h6m0 4h-6v6m-4 0v-6H4',
  music:
    'M9 17V6l11-2v11M9 10l11-2M9 17a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0ZM20 15a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0Z',
  folder: 'M3 7V5h6l2 2h10v12H3ZM3 10h18',
  source:
    'M12 9a3 3 0 1 1 0 6 3 3 0 1 1 0-6ZM7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10M4 4a11 11 0 0 0 0 16M20 4a11 11 0 0 1 0 16',
  cloud: 'M7 18a4 4 0 0 1-.4-8A5.5 5.5 0 0 1 17.5 8.5a3.5 3.5 0 0 1 .5 9.5Z',
  compass: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm3.2 5.8-1.9 4.5-4.5 1.9 1.9-4.5Z',
  disc: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
  refresh: 'M20 11a8 8 0 1 0 2 5.3M20 4v7h-7',
  crosshair: 'M12 3v4m0 10v4M3 12h4m10 0h4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z',
  locate: 'M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10Zm0-8a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  sliders: 'M4 8h9m4 0h3M4 16h3m4 0h9M13 5v6M7 13v6',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.3l2-1.6-2-3.4-2.4.9a7.7 7.7 0 0 0-2.2-1.3L14.3 3h-4l-.4 2.3a7.7 7.7 0 0 0-2.2 1.3l-2.4-.9-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.6l-2 1.6 2 3.4 2.4-.9a7.7 7.7 0 0 0 2.2 1.3l.4 2.3h4l.4-2.3a7.7 7.7 0 0 0 2.2-1.3l2.4.9 2-3.4-2-1.6c.1-.4.1-.9.1-1.3Z',
  reset: 'M4 5v6h6M4 11a8 8 0 1 1 1 6',
  check: 'm5 12 4.5 4.5L19 7',
  list: 'M4 6h16M4 12h16M4 18h10',
  palette:
    'M12 3a9 9 0 0 0 0 18h1.5a2.5 2.5 0 0 0 0-5H12a2 2 0 0 1 0-4h4.5A4.5 4.5 0 0 0 21 7.5C21 5 17 3 12 3Zm-4 7h.01M9.5 6.5h.01M14.5 6.5h.01M17 9.5h.01',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM5 20a7 7 0 0 1 14 0',
};
export type MusicIconName = keyof typeof paths;
defineProps<{ name: MusicIconName }>();
</script>
<template>
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    stroke-linejoin="round"
    stroke-linecap="round"
    :stroke-width="name === 'pause' || name === 'more' ? 3.2 : 1.75"
  >
    <path
      :d="paths[name]"
      :fill="['play', 'previous', 'next', 'liked'].includes(name) ? 'currentColor' : 'none'"
    />
  </svg>
</template>
