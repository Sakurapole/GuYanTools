import { describe, expect, it } from 'vitest';
import {
  appendBoundedTerminalOutput,
  BoundedTerminalWriteQueue,
  mergeBoundedTerminalOutput,
  terminalOutputDelta,
} from './terminal-output-buffer';

describe('appendBoundedTerminalOutput', () => {
  it('keeps only the newest characters', () => {
    expect(appendBoundedTerminalOutput('abc', 'defg', 5)).toBe('cdefg');
  });

  it('truncates a single chunk larger than the history limit', () => {
    expect(appendBoundedTerminalOutput('', '0123456789', 4)).toBe('6789');
  });
});

describe('BoundedTerminalWriteQueue', () => {
  it('keeps write order while pending output stays below the limit', () => {
    const queue = new BoundedTerminalWriteQueue(5);

    queue.enqueue('ab');
    queue.enqueue('cd');

    expect(queue.take()).toEqual({ data: 'abcd', reset: false, suppressResponses: false });
  });

  it('pauses the producer while a delayed writer drains ordered chunks', async () => {
    const queue = new BoundedTerminalWriteQueue(8, 2, 3);
    const rendered: string[] = [];
    let produced = 0;
    let maximumQueued = 0;

    while (produced < 30 || queue.hasPending()) {
      while (produced < 30 && !queue.isPaused) {
        queue.enqueue('x');
        produced += 1;
        maximumQueued = Math.max(maximumQueued, queue.queuedCharacters);
      }

      if (queue.hasPending()) {
        const batch = queue.take();
        await new Promise((resolve) => setTimeout(resolve, 1));
        rendered.push(batch.data);
        queue.completeWrite();
      }
    }

    expect(rendered.join('')).toBe('x'.repeat(30));
    expect(maximumQueued).toBeLessThanOrEqual(8);
  });

  it('resets after an in-flight write and discards only pre-clear pending data', () => {
    const queue = new BoundedTerminalWriteQueue(8, 2, 3);
    queue.enqueue('before');
    const inFlight = queue.take();

    queue.enqueue('', false, true);
    queue.enqueue('after');

    queue.completeWrite();

    expect(inFlight.data).toBe('bef');
    expect(queue.take()).toEqual({ data: 'aft', reset: true, suppressResponses: false });
  });
});

describe('terminal output snapshots', () => {
  it('merges a main-process snapshot with output received during hydration', () => {
    expect(mergeBoundedTerminalOutput('new', 'old-new', 20)).toBe('old-new');
  });

  it('renders only the appended suffix for a rolling bounded buffer', () => {
    expect(terminalOutputDelta('abcdef', 'defghi')).toEqual({ data: 'ghi', reset: false });
  });

  it('requests a reset when two snapshots have no recoverable overlap', () => {
    expect(terminalOutputDelta('abcdef', 'xyz')).toEqual({ data: 'xyz', reset: true });
  });

  it('requests a reset when the visible snapshot is cleared', () => {
    expect(terminalOutputDelta('abcdef', '')).toEqual({ data: '', reset: true });
  });
});
