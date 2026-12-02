import { describe, expect, it } from 'vitest';
import { decodeBrokerFrames, encodeBrokerFrame } from './broker_protocol';

describe('terminal broker frames', () => {
  it('keeps partial frames until the remaining bytes arrive', () => {
    const frame = encodeBrokerFrame({ type: 'data', data: 'hello' });
    const partial = decodeBrokerFrames(frame.subarray(0, 6));
    expect(partial.messages).toEqual([]);
    expect(partial.rest).toEqual(frame.subarray(0, 6));

    const complete = decodeBrokerFrames(Buffer.concat([partial.rest, frame.subarray(6)]));
    expect(complete.messages).toEqual([{ type: 'data', data: 'hello' }]);
    expect(complete.rest).toEqual(Buffer.alloc(0));
  });

  it('decodes multiple messages in one pipe chunk', () => {
    const chunk = Buffer.concat([
      encodeBrokerFrame({ type: 'state', status: 'running', processId: 12 }),
      encodeBrokerFrame({ type: 'exit', exitCode: 0 }),
    ]);
    expect(decodeBrokerFrames(chunk).messages).toEqual([
      { type: 'state', status: 'running', processId: 12 },
      { type: 'exit', exitCode: 0 },
    ]);
  });

  it('preserves a structured broker startup error frame', () => {
    const error = { type: 'error' as const, message: 'spawn elevated pty failed' };
    expect(decodeBrokerFrames(encodeBrokerFrame(error)).messages).toEqual([error]);
  });

  it('rejects oversized frame declarations', () => {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(16 * 1024 * 1024 + 1);
    expect(() => decodeBrokerFrames(header)).toThrow('frame too large');
  });
});