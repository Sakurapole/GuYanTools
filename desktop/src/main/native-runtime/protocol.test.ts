import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_NATIVE_RUNTIME_MESSAGE_BYTES,
  decodeNativeRuntimeMessage,
  encodeNativeRuntimeMessage,
} from './protocol';

describe('native runtime protocol', () => {
  it('decodes the shared Rust/TypeScript protocol fixtures', () => {
    const fixtureRoot = path.resolve(process.cwd(), '..', 'native_apps', 'crates', 'runtime-protocol', 'fixtures');
    for (const name of ['handshake', 'ping', 'request', 'response', 'event', 'error']) {
      const fixture = fs.readFileSync(path.join(fixtureRoot, `${name}.json`), 'utf8');
      expect(decodeNativeRuntimeMessage(fixture).version).toBe(1);
    }
  });

  it('round-trips a request envelope', () => {
    const message: import('@/contracts/native_runtime').NativeRuntimeMessage = {
      version: 1,
      type: 'request' as const,
      id: 'request-1',
      channel: 'runtime.lifecycle.ready',
      payload: { generation: 3 },
    };

    expect(decodeNativeRuntimeMessage(encodeNativeRuntimeMessage(message))).toEqual(message);
  });

  it('rejects an unsupported protocol version', () => {
    expect(() => decodeNativeRuntimeMessage(JSON.stringify({ version: 2, type: 'event' }))).toThrow(
      'NATIVE_RUNTIME_PROTOCOL_VERSION_UNSUPPORTED'
    );
  });

  it('rejects a response without an id', () => {
    expect(() =>
      decodeNativeRuntimeMessage(JSON.stringify({ version: 1, type: 'response', ok: true }))
    ).toThrow('NATIVE_RUNTIME_MESSAGE_INVALID');
  });

  it('rejects unknown message types', () => {
    expect(() =>
      decodeNativeRuntimeMessage(JSON.stringify({ version: 1, type: 'unknown' }))
    ).toThrow('NATIVE_RUNTIME_MESSAGE_INVALID');
  });

  it('rejects messages above the control size limit', () => {
    const payload = 'x'.repeat(MAX_NATIVE_RUNTIME_MESSAGE_BYTES);
    expect(() =>
      encodeNativeRuntimeMessage({ version: 1, type: 'event', channel: 'test', payload })
    ).toThrow('NATIVE_RUNTIME_MESSAGE_TOO_LARGE');
  });
});
