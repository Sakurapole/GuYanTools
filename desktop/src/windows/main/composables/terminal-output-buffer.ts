// JavaScript string code units per session; this is not a UTF-8 byte limit.
export const TERMINAL_RENDER_BUFFER_LIMIT = 1024 * 1024;
export const TERMINAL_WRITE_HIGH_WATERMARK = 256 * 1024;
export const TERMINAL_WRITE_LOW_WATERMARK = 64 * 1024;
export const TERMINAL_WRITE_CHUNK_SIZE = 32 * 1024;

export interface TerminalWriteBatch {
  data: string;
  reset: boolean;
  suppressResponses: boolean;
}

function longestSuffixPrefixOverlap(left: string, right: string) {
  const maxLength = Math.min(left.length, right.length);
  if (!maxLength) return 0;

  const prefix = right.slice(0, maxLength);
  const table = new Uint32Array(maxLength);
  for (let index = 1, matched = 0; index < maxLength; index += 1) {
    while (matched > 0 && prefix[index] !== prefix[matched]) matched = table[matched - 1];
    if (prefix[index] === prefix[matched]) matched += 1;
    table[index] = matched;
  }

  let matched = 0;
  for (const char of left.slice(-maxLength)) {
    while (matched > 0 && char !== prefix[matched]) matched = table[matched - 1];
    if (char === prefix[matched]) matched += 1;
    if (matched === maxLength) matched = table[matched - 1];
  }
  return matched;
}

export function appendBoundedTerminalOutput(
  current: string,
  chunk: string,
  limit = TERMINAL_RENDER_BUFFER_LIMIT
) {
  if (!chunk) return current;
  const next = current + chunk;
  return next.length <= limit ? next : next.slice(next.length - limit);
}

export function mergeBoundedTerminalOutput(
  current: string,
  snapshot: string,
  limit = TERMINAL_RENDER_BUFFER_LIMIT
) {
  if (!current) return snapshot.slice(-limit);
  if (!snapshot) return current;
  if (snapshot.startsWith(current)) return snapshot.slice(-limit);
  if (current.startsWith(snapshot)) return current;

  const overlap = longestSuffixPrefixOverlap(current, snapshot);
  if (overlap) return appendBoundedTerminalOutput(current, snapshot.slice(overlap), limit);

  return snapshot.slice(-limit);
}

export function terminalOutputDelta(previous: string, next: string) {
  if (!next && previous) return { data: '', reset: true };
  if (!next || next === previous) return { data: '', reset: false };
  if (!previous) return { data: next, reset: false };
  if (next.startsWith(previous)) return { data: next.slice(previous.length), reset: false };

  const overlap = longestSuffixPrefixOverlap(previous, next);
  if (overlap) return { data: next.slice(overlap), reset: false };
  return { data: next, reset: true };
}

export class BoundedTerminalWriteQueue {
  private pendingData = '';
  private inFlightLength = 0;
  private pendingReset = false;
  private pendingSuppression = false;
  private paused = false;

  constructor(
    private readonly highWatermark = TERMINAL_WRITE_HIGH_WATERMARK,
    private readonly lowWatermark = TERMINAL_WRITE_LOW_WATERMARK,
    private readonly chunkSize = TERMINAL_WRITE_CHUNK_SIZE
  ) {}

  enqueue(data: string, suppressResponses = false, reset = false) {
    if (!data && !reset) return this.paused;
    this.pendingSuppression ||= suppressResponses;
    if (reset) {
      this.pendingData = '';
      this.pendingReset = true;
    }
    this.pendingData += data;
    return this.updateBackpressure();
  }

  hasPending() {
    return this.pendingData.length > 0 || this.pendingReset;
  }

  clear() {
    this.pendingData = '';
    this.pendingSuppression = false;
    this.pendingReset = false;
    this.inFlightLength = 0;
    this.paused = false;
  }

  take(maxLength = this.chunkSize): TerminalWriteBatch {
    const length = Math.min(maxLength, this.chunkSize, this.pendingData.length);
    const batch = {
      data: this.pendingData.slice(0, length),
      reset: this.pendingReset,
      suppressResponses: this.pendingSuppression,
    };
    this.pendingReset = false;
    this.pendingData = this.pendingData.slice(length);
    this.inFlightLength = length;
    if (!this.pendingData) this.pendingSuppression = false;
    return batch;
  }

  completeWrite() {
    this.inFlightLength = 0;
    return this.updateBackpressure();
  }

  get queuedCharacters() {
    return this.pendingData.length + this.inFlightLength;
  }

  get isPaused() {
    return this.paused;
  }

  private updateBackpressure() {
    const queued = this.queuedCharacters;
    if (!this.paused && queued >= this.highWatermark) this.paused = true;
    else if (this.paused && queued <= this.lowWatermark) this.paused = false;
    return this.paused;
  }
}
