import type { MusicLoopMode, MusicQueueSnapshot, MusicSong } from '@/contracts/music';

/** Host-owned queue state. It contains no renderer or source-plugin dependencies. */
export class MusicQueue {
  private items: MusicSong[] = [];
  private currentIndex = -1;
  private version = 0;
  private loopMode: MusicLoopMode = 'off';
  private randomOrder: number[] = [];

  constructor(items: readonly MusicSong[] = []) {
    this.replace(items);
  }

  snapshot(): MusicQueueSnapshot {
    return structuredClone({
      items: this.items,
      currentIndex: this.currentIndex,
      version: this.version,
      loopMode: this.loopMode,
    });
  }

  get shuffleOrder() {
    return [...this.randomOrder];
  }

  restore(
    snapshot: Pick<MusicQueueSnapshot, 'items' | 'currentIndex' | 'loopMode'>,
    order: number[]
  ) {
    this.replace(snapshot.items, snapshot.currentIndex);
    this.setLoopMode(snapshot.loopMode);
    // A damaged permutation must never leave the current song unreachable.
    if (
      this.loopMode === 'shuffle' &&
      Array.isArray(order) &&
      order.length === this.items.length &&
      new Set(order).size === order.length &&
      order.every((index) => Number.isInteger(index) && index >= 0 && index < order.length)
    ) {
      this.randomOrder = [...order];
    }
  }

  current(): MusicSong | null {
    return this.currentIndex >= 0 ? structuredClone(this.items[this.currentIndex]) : null;
  }

  replace(items: readonly MusicSong[], currentIndex = items.length ? 0 : -1): MusicQueueSnapshot {
    if (!Array.isArray(items)) throw new Error('MUSIC_QUEUE_ITEMS_INVALID');
    if (!Number.isInteger(currentIndex) || currentIndex < -1 || currentIndex >= items.length)
      throw new Error('MUSIC_QUEUE_INDEX_INVALID');
    this.items = structuredClone([...items]);
    this.currentIndex = currentIndex;
    this.resetRandomOrder();
    this.version += 1;
    return this.snapshot();
  }

  enqueue(song: MusicSong, placement: 'next' | 'last' = 'last'): MusicQueueSnapshot {
    const value = structuredClone(song);
    const insertNext = placement === 'next' && this.currentIndex >= 0;
    if (!insertNext) {
      this.items.push(value);
      if (this.currentIndex < 0) this.currentIndex = 0;
    } else {
      this.items.splice(this.currentIndex + 1, 0, value);
    }
    this.resetRandomOrder(insertNext);
    this.version += 1;
    return this.snapshot();
  }

  remove(index: number): MusicQueueSnapshot {
    this.assertIndex(index);
    this.items.splice(index, 1);
    if (!this.items.length) this.currentIndex = -1;
    else if (index < this.currentIndex) this.currentIndex -= 1;
    else if (index === this.currentIndex)
      this.currentIndex = Math.min(this.currentIndex, this.items.length - 1);
    this.resetRandomOrder();
    this.version += 1;
    return this.snapshot();
  }

  play(index: number): MusicSong {
    this.assertIndex(index);
    this.currentIndex = index;
    this.version += 1;
    return structuredClone(this.items[index]);
  }

  private nextIndex(manual: boolean) {
    if (this.currentIndex < 0) return -1;
    if (!manual && this.loopMode === 'one') return this.currentIndex;
    if (this.loopMode === 'shuffle') return this.randomNeighbor(1);
    if (this.currentIndex + 1 < this.items.length) return this.currentIndex + 1;
    return this.loopMode === 'all' ? 0 : -1;
  }

  peekNext(): MusicSong | null {
    const index = this.nextIndex(false);
    return index < 0 ? null : structuredClone(this.items[index]);
  }

  next(manual = false): MusicSong | null {
    const index = this.nextIndex(manual);
    if (index < 0) return null;
    if (!manual && this.loopMode === 'one') return this.current();
    this.currentIndex = index;
    this.version += 1;
    return this.current();
  }

  previous(): MusicSong | null {
    if (!this.items.length || this.currentIndex < 0) return null;
    if (this.loopMode === 'shuffle') this.currentIndex = this.randomNeighbor(-1);
    else if (this.currentIndex > 0) this.currentIndex -= 1;
    else if (this.loopMode === 'all') this.currentIndex = this.items.length - 1;
    else return null;
    this.version += 1;
    return this.current();
  }

  setLoopMode(mode: MusicLoopMode): MusicQueueSnapshot {
    if (!['off', 'one', 'all', 'shuffle'].includes(mode))
      throw new Error('MUSIC_QUEUE_LOOP_MODE_INVALID');
    if (mode === this.loopMode) return this.snapshot();
    this.loopMode = mode;
    this.resetRandomOrder();
    this.version += 1;
    return this.snapshot();
  }

  // Keep the displayed queue stable. Preloading, manual skip and natural end must agree.
  private resetRandomOrder(insertNext = false) {
    this.randomOrder = [];
    if (this.loopMode !== 'shuffle') return;
    const next = insertNext ? this.currentIndex + 1 : -1;
    const rest = this.items.map((_, i) => i).filter((i) => i !== this.currentIndex && i !== next);
    this.mix(rest, Math.random);
    if (insertNext) rest.unshift(next);
    if (this.currentIndex >= 0) rest.unshift(this.currentIndex);
    this.randomOrder = rest;
  }

  private randomNeighbor(direction: 1 | -1) {
    const index = this.randomOrder.indexOf(this.currentIndex);
    const length = this.randomOrder.length;
    return this.randomOrder[(index + direction + length) % length];
  }

  private mix<T>(items: T[], random: () => number) {
    for (let index = items.length - 1; index > 0; index -= 1) {
      const next = Math.floor(random() * (index + 1));
      [items[index], items[next]] = [items[next], items[index]];
    }
  }

  shuffle(random: () => number = Math.random): MusicQueueSnapshot {
    if (this.items.length < 2) return this.snapshot();
    const current = this.current();
    const rest = this.items.filter((_item, index) => index !== this.currentIndex);
    this.mix(rest, random);
    this.items = current ? [current, ...rest] : rest;
    this.currentIndex = current ? 0 : -1;
    this.resetRandomOrder();
    this.version += 1;
    return this.snapshot();
  }

  private assertIndex(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= this.items.length)
      throw new Error('MUSIC_QUEUE_INDEX_INVALID');
  }
}
