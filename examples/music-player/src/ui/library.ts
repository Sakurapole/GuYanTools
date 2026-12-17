export const tracks = [
  { id: 'sunset', title: '落日航线', genre: 'Chillhop', seconds: 60 },
  { id: 'forest', title: '雾林漫步', genre: 'Ambient', seconds: 68 },
  { id: 'blue', title: '玻璃海', genre: 'Dream Pop', seconds: 53 },
  { id: 'night', title: '夜行电台', genre: 'Synthwave', seconds: 47 },
  { id: 'amber', title: '橘色信笺', genre: 'Lo-Fi', seconds: 56 },
  { id: 'hills', title: '远山来风', genre: 'Downtempo', seconds: 72 },
].map(track => ({
  ...track,
  src: `asset:dist/assets/${track.id}.ogg`,
  cover: `asset:dist/assets/${track.id}.webp`,
}));

export type Track = (typeof tracks)[number];

export function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}
