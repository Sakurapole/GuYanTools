import { describe, expect, it } from 'vitest';
import type { MusicSong } from '@/contracts/music';
import { MusicQueue } from './music_queue';

const song = (ref: string): MusicSong => ({
  ref,
  sourceId: 'test',
  sourceSongId: ref,
  title: ref,
  artists: [{ name: 'Artist' }],
  availability: 'playable',
});

describe('MusicQueue', () => {
  it('replaces, inserts and removes songs while preserving the current entry', () => {
    const queue = new MusicQueue([song('a'), song('b')]);
    queue.play(1);
    queue.enqueue(song('c'), 'next');
    expect(queue.snapshot().items.map((item) => item.ref)).toEqual(['a', 'b', 'c']);
    expect(queue.current()?.ref).toBe('b');
    queue.remove(0);
    expect(queue.snapshot().items.map((item) => item.ref)).toEqual(['b', 'c']);
    expect(queue.snapshot().currentIndex).toBe(0);
  });

  it('honours loop modes at queue boundaries', () => {
    const queue = new MusicQueue([song('a'), song('b')]);
    expect(queue.next()?.ref).toBe('b');
    expect(queue.next()).toBeNull();
    queue.setLoopMode('all');
    expect(queue.next()?.ref).toBe('a');
    queue.setLoopMode('one');
    expect(queue.next()?.ref).toBe('a');
  });

  it('shuffles the queue without losing the current song', () => {
    const queue = new MusicQueue([song('a'), song('b'), song('c')]);
    queue.play(1);
    queue.shuffle(() => 0);
    expect(queue.current()?.ref).toBe('b');
    expect(queue.snapshot().items.map((item) => item.ref)).toEqual(['b', 'c', 'a']);
  });

  it('preloads the same random successor that plays, then returns to the original order', () => {
    const items = ['a', 'b', 'c', 'd'].map(song);
    const queue = new MusicQueue(items);
    queue.play(3);
    queue.setLoopMode('shuffle');
    const upcoming = queue.peekNext();
    expect(upcoming).not.toEqual(items[3]);
    expect(queue.peekNext()).toEqual(upcoming);
    expect(queue.next()).toEqual(upcoming);
    expect(queue.previous()).toEqual(items[3]);
    const cycle = items.map(() => queue.next(true)?.ref);
    expect(new Set(cycle)).toEqual(new Set(['a', 'b', 'c', 'd']));
    expect(queue.snapshot().items).toEqual(items);
    queue.play(1);
    queue.setLoopMode('off');
    expect(queue.next()).toEqual(items[2]);
  });

  it('honours play-next insertion, removals and an empty queue in random mode', () => {
    const queue = new MusicQueue();
    queue.setLoopMode('shuffle');
    expect(queue.next()).toBeNull();
    queue.enqueue(song('a'));
    expect(queue.peekNext()?.ref).toBe('a');
    queue.enqueue(song('b'));
    queue.enqueue(song('c'), 'next');
    expect(queue.next()?.ref).toBe('c');
    queue.remove(0);
    expect(queue.previous()?.ref).toBe('b');
    queue.replace([]);
    expect(queue.peekNext()).toBeNull();
    expect(queue.previous()).toBeNull();
  });

  it('isolates snapshots from internal state', () => {
    const queue = new MusicQueue([song('a')]);
    const snapshot = queue.snapshot();
    snapshot.items[0].title = 'changed';
    expect(queue.current()?.title).toBe('a');
  });
});
