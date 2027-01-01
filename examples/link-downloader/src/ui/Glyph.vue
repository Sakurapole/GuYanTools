<script lang="ts" setup>
const paths = {
  link: 'M10 13a5 5 0 0 0 7.6.6l3-3a5 5 0 0 0-7.1-7.1L12 5 M14 11a5 5 0 0 0-7.6-.6l-3 3a5 5 0 0 0 7.1 7.1L12 19',
  qr: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h4v4 M14 21h2 M21 14h.1',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z M14 2v6h6 M8 12h8 M8 16h6',
  torrent: 'M4 5v9a8 8 0 0 0 16 0V5h-5v9a3 3 0 0 1-6 0V5z M4 10h5 M15 10h5',
  web: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M2 12h20 M12 2a15 15 0 0 0 0 20 15 15 0 0 0 0-20',
  send: 'M21 3 3 10l7 4 4 7Z M10 14 21 3',
  folder: 'M2 7a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z M2 10h20',
  window: 'M13 4H4v16h16v-9 M15 3h6v6 M11 13 21 3',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v4h16v-4',
  media: 'M3 5h18v14H3z M10 9v6l5-3z',
  refresh: 'M20 9a9 9 0 1 0 0 6 M20 4v5h-5',
  settings: 'M3 6h5 M12 6h9 M3 18h9 M16 18h5 M8 4h4v4H8z M12 16h4v4h-4z',
};
defineProps<{ name: keyof typeof paths }>();
</script>

<template>
  <svg
    class="ld-glyph"
    viewBox="0 0 24 24"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="paths[name]" />
  </svg>
</template>
