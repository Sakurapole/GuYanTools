import type {
  MusicHeartQueue,
  MusicLoopMode,
  MusicQueueSnapshot,
  MusicSong,
} from '@/contracts/music';

/** Host-owned queue state. It contains no renderer or source-plugin dependencies. */
export class MusicQueue {
  private items: MusicSong[] = [];
  private currentIndex = -1;
  private version = 0;
  private loopMode: MusicLoopMode = 'off';
  private randomOrder: number[] = [];
  private heart?: MusicHeartQueue;

  constructor(items: readonly MusicSong[] = []) {
    this.replace(items);
  }

  snapshot(): MusicQueueSnapshot {
    return structuredClone({
      items: this.items,
      currentIndex: this.currentIndex,
      version: this.version,
      loopMode: this.loopMode,
      ...(this.heart && { heart: this.heart }),
    });
  }

  get shuffleOrder() {
    return [...this.randomOrder];
  }

  restore(
    snapshot: Pick<MusicQueueSnapshot, 'items' | 'currentIndex' | 'loopMode' | 'heart'>,
    order: number[]
  ) {
    this.replace(snapshot.items, snapshot.currentIndex);
    if (snapshot.heart && this.validHeart(snapshot.heart, snapshot.items))
      this.heart = { sourceId: snapshot.heart.sourceId, collectionId: snapshot.heart.collectionId };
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

  get revision() {
    return this.version;
  }

  private validHeart(value: MusicHeartQueue, items: readonly MusicSong[]) {
    return (
      typeof value.sourceId === 'string' &&
      !['local', 'guyan'].includes(value.sourceId) &&
      typeof value.collectionId === 'string' &&
      value.collectionId.trim().length > 0 &&
      value.collectionId.length <= 128 &&
      items.length > 0 &&
      items.every((song) => song.sourceId === value.sourceId)
    );
  }

  heartBoundary(manual = false) {
    if (!this.heart || this.currentIndex < 0 || (!manual && this.loopMode === 'one')) return;
    const tail = this.loopMode === 'shuffle' ? this.randomOrder.at(-1) : this.items.length - 1;
    if (this.currentIndex === tail) return { ...this.heart };
  }

  endHeart(sourceId?: string) {
    if (!this.heart || (sourceId && this.heart.sourceId !== sourceId)) return false;
    this.heart = undefined;
    this.version++;
    return true;
  }

  appendHeartBatch(batch: MusicSong[]) {
    if (!this.heart || !this.validHeart(this.heart, batch))
      throw new Error('MUSIC_QUEUE_ITEMS_INVALID');
    // Retain the current track at rollover. Older history is already in recent plays.
    if (this.items.length + batch.length > 5000)
      return this.replace([this.items[this.currentIndex], ...batch], 0, this.heart);
    const start = this.items.length;
    this.items.push(...structuredClone(batch));
    if (this.loopMode === 'shuffle') {
      const order = batch.map((_, i) => start + i);
      this.mix(order, Math.random);
      this.randomOrder.push(...order);
    }
    this.version++;
    return this.snapshot();
  }

  replace(
    items: readonly MusicSong[],
    currentIndex = items.length ? 0 : -1,
    heart?: MusicHeartQueue
  ): MusicQueueSnapshot {
    if (!Array.isArray(items)) throw new Error('MUSIC_QUEUE_ITEMS_INVALID');
    if (!Number.isInteger(currentIndex) || currentIndex < -1 || currentIndex >= items.length)
      throw new Error('MUSIC_QUEUE_INDEX_INVALID');
    if (heart && !this.validHeart(heart, items)) throw new Error('MUSIC_QUEUE_ITEMS_INVALID');
    this.heart = heart ? { sourceId: heart.sourceId, collectionId: heart.collectionId } : undefined;
    this.items = structuredClone([...items]);
    this.currentIndex = currentIndex;
    this.resetRandomOrder();
    this.version += 1;
    return this.snapshot();
  }

  enqueue(song: MusicSong, placement: 'next' | 'last' = 'last'): MusicQueueSnapshot {
    const value = structuredClone(song);
    this.heart = undefined;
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
    if (!this.items.length) {
      this.currentIndex = -1;
      this.heart = undefined;
    } else if (index < this.currentIndex) this.currentIndex -= 1;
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
