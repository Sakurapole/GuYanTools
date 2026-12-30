import { describe, expect, it } from 'vitest';
import type { MusicSong } from '@/contracts/music';
import { MusicCollectionsStore } from './music_collections';

const details = { name: ' 夜航 ', description: ' 风景 ', tags: ['夜晚', '旅行', '夜晚'] };
const track = (id: number): MusicSong => ({
  ref: 'local:' + id,
  sourceId: 'local',
  sourceSongId: String(id),
  title: 'Song ' + id,
  artists: [],
  availability: 'playable',
});

function createStore() {
  return new MusicCollectionsStore((song) => {
    if (song.sourceSongId === 'invalid') throw new Error('MUSIC_LOCAL_NOT_FOUND');
    return structuredClone(song);
  });
}

describe('MusicCollectionsStore', () => {
  it('protects the favorites playlist while supporting idempotent track changes', () => {
    const store = createStore();
    const id = store.snapshot().favorites.id;
    expect(() => store.update({ action: 'delete', id })).toThrow('MUSIC_PLAYLIST_PROTECTED');
    expect(() => store.update({ action: 'edit', id, details })).toThrow('MUSIC_PLAYLIST_PROTECTED');
    store.update({ action: 'add', id, items: [track(1), track(1)] });
    const value = store.update({ action: 'add', id, items: [track(1)] });
    expect(value.favorites.items).toEqual([track(1)]);
    const removed = store.update({ action: 'remove', id, ref: track(1).ref });
    expect(removed.favorites.items).toEqual([]);
  });

  it('supports creating, editing, moving, adding, removing and deleting a queue copy', () => {
    const store = createStore();
    const initial = store.update({ action: 'create', details, items: [track(1), track(2)] });
    const { id } = initial.playlists[0];
    expect(initial.playlists[0]).toMatchObject({
      name: '夜航',
      description: '风景',
      tags: ['夜晚', '旅行'],
    });
    initial.playlists[0].items.length = 0;
    store.update({ action: 'edit', id, details: { ...details, name: '新歌单' } });
    store.update({ action: 'create', details });
    store.update({ action: 'add', id, items: [track(3)] });
    const moved = store.update({ action: 'move', id, direction: -1 });
    expect(moved.playlists[0]).toMatchObject({
      id,
      name: '新歌单',
      items: [track(1), track(2), track(3)],
    });
    const removed = store.update({ action: 'remove', id, ref: track(1).ref });
    expect(removed.playlists[0].items).toEqual([track(2), track(3)]);
    expect(store.update({ action: 'delete', id }).playlists).toEqual([moved.playlists[1]]);
    expect(() => store.update({ action: 'delete', id })).toThrow('MUSIC_PLAYLIST_NOT_FOUND');
  });

  it('rejects invalid data without partial mutations', () => {
    const store = createStore();
    const before = store.snapshot();
    expect(() => store.update({ action: 'create', details: { ...details, name: '  ' } })).toThrow(
      'MUSIC_PLAYLIST_DETAILS_INVALID'
    );
    expect(() =>
      store.update({
        action: 'add',
        id: before.favorites.id,
        items: [track(1), { ...track(2), sourceSongId: 'invalid' }],
      })
    ).toThrow('MUSIC_LOCAL_NOT_FOUND');
    expect(store.snapshot()).toEqual(before);
  });

  it('keeps the most recent 100 distinct songs and clears the session on exit', () => {
    const store = createStore();
    for (let i = 0; i < 105; i++) store.recordPlayback(track(i));
    store.recordPlayback(track(55));
    const before = store.snapshot();
    store.recordPlayback(track(55));
    store.recordPlayback(null);
    expect(before.recent).toHaveLength(100);
    expect(before.recent.slice(0, 2)).toEqual([track(55), track(104)]);
    expect(store.snapshot()).toEqual(before);
    store.clear();
    expect(store.snapshot().recent).toEqual([]);
  });
});
