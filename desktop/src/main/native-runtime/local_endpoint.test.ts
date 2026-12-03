import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { LocalEndpoint, encodeFrame, readFrame } from './local_endpoint';

function connect(address: string) {
  return new Promise<net.Socket>((resolve, reject) => {
    const socket = net.createConnection(address, () => resolve(socket));
    socket.once('error', reject);
  });
}

describe('LocalEndpoint', () => {
  it('accepts the matching handshake and routes subsequent messages', async () => {
    const received: unknown[] = [];
    const endpoint = new LocalEndpoint({
      pluginId: 'guyantools.test',
      generation: 7,
      tokensVersion: '1.0.0',
      onMessage: (message) => { received.push(message); },
    });
    const started = await endpoint.start();
    const socket = await connect(started.address);

    socket.write(
      encodeFrame({
        version: 1,
        type: 'request',
        id: 'handshake',
        channel: 'runtime.handshake',
        payload: {
          pluginId: 'guyantools.test',
          generation: 7,
          tokensVersion: '1.0.0',
          sessionToken: started.sessionToken,
          protocolVersion: 1,
        },
      })
    );
    const response = await readFrame(socket);
    expect(response).toMatchObject({ type: 'response', id: 'handshake', ok: true });

    socket.write(
      encodeFrame({ version: 1, type: 'event', channel: 'test.event', payload: { value: 1 } })
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ channel: 'test.event' });

    socket.destroy();
    await endpoint.close();
    await endpoint.close();
  });

  it('rejects a wrong token without accepting the session', async () => {
    const endpoint = new LocalEndpoint({
      pluginId: 'guyantools.test',
      generation: 1,
      tokensVersion: '1.0.0',
      onMessage: () => undefined,
    });
    const started = await endpoint.start();
    const socket = await connect(started.address);
    socket.write(
      encodeFrame({
        version: 1,
        type: 'request',
        id: 'handshake',
        channel: 'runtime.handshake',
        payload: {
          pluginId: 'guyantools.test',
          generation: 1,
          tokensVersion: '1.0.0',
          sessionToken: `${started.sessionToken}-wrong`,
          protocolVersion: 1,
        },
      })
    );
    await expect(readFrame(socket)).resolves.toMatchObject({
      type: 'response',
      id: 'handshake',
      ok: false,
      error: { code: 'NATIVE_RUNTIME_HANDSHAKE_REJECTED' },
    });
    socket.destroy();
    await endpoint.close();
  });

  it('rejects a handshake with a different plugin identity or generation', async () => {
    const endpoint = new LocalEndpoint({
      pluginId: 'guyantools.test',
      generation: 3,
      tokensVersion: '1.0.0',
      onMessage: () => undefined,
    });
    const started = await endpoint.start();
    const socket = await connect(started.address);
    socket.write(encodeFrame({
      version: 1,
      type: 'request',
      id: 'handshake',
      channel: 'runtime.handshake',
      payload: {
        pluginId: 'guyantools.other',
        generation: 2,
        tokensVersion: '1.0.0',
        sessionToken: started.sessionToken,
        protocolVersion: 1,
      },
    }));
    await expect(readFrame(socket)).resolves.toMatchObject({
      type: 'response',
      ok: false,
      error: { code: 'NATIVE_RUNTIME_HANDSHAKE_REJECTED' },
    });
    socket.destroy();
    await endpoint.close();
  });

  it('rejects a second simultaneous client', async () => {
    const endpoint = new LocalEndpoint({
      pluginId: 'guyantools.test',
      generation: 1,
      tokensVersion: '1.0.0',
      onMessage: () => undefined,
    });
    const started = await endpoint.start();
    const first = await connect(started.address);
    const second = await connect(started.address);
    const secondClosed = new Promise<void>((resolve) => {
      second.once('close', () => resolve());
      second.once('error', () => resolve());
    });
    await secondClosed;
    expect(first.destroyed).toBe(false);
    expect(second.destroyed).toBe(true);
    first.destroy();
    await endpoint.close();
  });
});
