import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { NativeRuntimeMessage } from '@/contracts/native_runtime';
import { decodeNativeRuntimeMessage, encodeNativeRuntimeMessage } from './protocol';

const FRAME_HEADER_BYTES = 4;
const MAX_FRAME_BYTES = 1024 * 1024;

export interface LocalEndpointOptions {
  pluginId: string;
  generation: number;
  tokensVersion: string;
  onMessage: (message: NativeRuntimeMessage) => void | Promise<void>;
  onAuthenticated?: () => void;
}
export interface LocalEndpointStarted {
  address: string;
  sessionToken: string;
  transport: 'named-pipe' | 'unix-socket';
}
function frameBytes(message: NativeRuntimeMessage) {
  const payload = Buffer.from(encodeNativeRuntimeMessage(message), 'utf8');
  if (payload.length > MAX_FRAME_BYTES) throw new Error('NATIVE_RUNTIME_MESSAGE_TOO_LARGE');
  const frame = Buffer.allocUnsafe(FRAME_HEADER_BYTES + payload.length);
  frame.writeUInt32BE(payload.length, 0);
  payload.copy(frame, FRAME_HEADER_BYTES);
  return frame;
}

export function encodeFrame(message: NativeRuntimeMessage) {
  return frameBytes(message);
}

export function readFrame(socket: net.Socket): Promise<NativeRuntimeMessage> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < FRAME_HEADER_BYTES) return;
      const length = buffer.readUInt32BE(0);
      if (length > MAX_FRAME_BYTES) {
        cleanup();
        reject(new Error('NATIVE_RUNTIME_MESSAGE_TOO_LARGE'));
        return;
      }
      if (buffer.length < FRAME_HEADER_BYTES + length) return;
      const payload = buffer.subarray(FRAME_HEADER_BYTES, FRAME_HEADER_BYTES + length);
      cleanup();
      try {
        resolve(decodeNativeRuntimeMessage(payload));
      } catch (error) {
        reject(error);
      }
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('NATIVE_RUNTIME_CONNECTION_CLOSED'));
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
  });
}

export class LocalEndpoint {
  private server: net.Server | null = null;
  private client: net.Socket | null = null;
  private address = '';
  private socketDirectory: string | null = null;
  private sessionToken = '';
  private buffer = Buffer.alloc(0);
  private authenticated = false;

  constructor(private readonly options: LocalEndpointOptions) {}

  async start(): Promise<LocalEndpointStarted> {
    if (this.server) {
      return {
        address: this.address,
        sessionToken: this.sessionToken,
        transport: process.platform === 'win32' ? 'named-pipe' : 'unix-socket',
      };
    }
    this.sessionToken = crypto.randomBytes(32).toString('base64url');
    const server = net.createServer((socket) => this.acceptSocket(socket));
    this.server = server;
    if (process.platform === 'win32') {
      this.address = `\\\\.\\pipe\\guyantools-native-${crypto.randomBytes(12).toString('hex')}`;
      await this.listen(server, this.address);
      return { address: this.address, sessionToken: this.sessionToken, transport: 'named-pipe' };
    }
    this.socketDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-native-'));
    await fs.chmod(this.socketDirectory, 0o700);
    this.address = path.join(this.socketDirectory, 'runtime.sock');
    await this.listen(server, this.address);
    await fs.chmod(this.address, 0o600);
    return { address: this.address, sessionToken: this.sessionToken, transport: 'unix-socket' };
  }

  async close() {
    const server = this.server;
    this.server = null;
    this.authenticated = false;
    this.buffer = Buffer.alloc(0);
    this.client?.destroy();
    this.client = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    if (process.platform !== 'win32' && this.socketDirectory) {
      await fs.rm(this.socketDirectory, { recursive: true, force: true }).catch((): void => {});
      this.socketDirectory = null;
    }
  }

  send(message: NativeRuntimeMessage) {
    if (!this.client || !this.authenticated || this.client.destroyed) {
      throw new Error('NATIVE_RUNTIME_CONNECTION_UNAVAILABLE');
    }
    this.client.write(frameBytes(message));
  }

  private acceptSocket(socket: net.Socket) {
    if (this.client && !this.client.destroyed) {
      socket.once('error', (): void => {});
      socket.destroy(new Error('NATIVE_RUNTIME_CONNECTION_ALREADY_ACTIVE'));
      return;
    }
    this.client = socket;
    this.authenticated = false;
    this.buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => this.handleData(socket, chunk));
    socket.once('close', () => {
      if (this.client === socket) {
        this.client = null;
        this.authenticated = false;
        this.buffer = Buffer.alloc(0);
      }
    });
    socket.once('error', (): void => {});
  }

  private handleData(socket: net.Socket, chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= FRAME_HEADER_BYTES) {
      const length = this.buffer.readUInt32BE(0);
      if (length > MAX_FRAME_BYTES) {
        socket.destroy(new Error('NATIVE_RUNTIME_MESSAGE_TOO_LARGE'));
        return;
      }
      if (this.buffer.length < FRAME_HEADER_BYTES + length) return;
      const payload = this.buffer.subarray(FRAME_HEADER_BYTES, FRAME_HEADER_BYTES + length);
      this.buffer = this.buffer.subarray(FRAME_HEADER_BYTES + length);
      let message: NativeRuntimeMessage;
      try {
        message = decodeNativeRuntimeMessage(payload);
      } catch {
        socket.destroy(new Error('NATIVE_RUNTIME_MESSAGE_INVALID'));
        return;
      }
      if (!this.authenticated) {
        if (!this.authenticate(socket, message)) return;
        continue;
      }
      void this.options.onMessage(message);
    }
  }

  private authenticate(socket: net.Socket, message: NativeRuntimeMessage) {
    const payload = message.payload as {
      pluginId?: unknown;
      generation?: unknown;
      sessionToken?: unknown;
      protocolVersion?: unknown;
      tokensVersion?: unknown;
    } | null;
    const token = typeof payload?.sessionToken === 'string' ? payload.sessionToken : '';
    const expected = Buffer.from(this.sessionToken);
    const received = Buffer.from(token);
    const tokenMatches =
      expected.length === received.length && crypto.timingSafeEqual(expected, received);
    const accepted =
      message.type === 'request' &&
      message.id &&
      message.channel === 'runtime.handshake' &&
      payload?.pluginId === this.options.pluginId &&
      payload?.generation === this.options.generation &&
      payload?.protocolVersion === 1 &&
      payload?.tokensVersion === this.options.tokensVersion &&
      tokenMatches;
    if (!accepted) {
      const rejectedFields = [
        message.type !== 'request' ? 'type' : null,
        !message.id ? 'id' : null,
        message.channel !== 'runtime.handshake' ? 'channel' : null,
        payload?.pluginId !== this.options.pluginId ? 'pluginId' : null,
        payload?.generation !== this.options.generation ? 'generation' : null,
        payload?.protocolVersion !== 1 ? 'protocolVersion' : null,
        payload?.tokensVersion !== this.options.tokensVersion ? 'tokensVersion' : null,
        !tokenMatches ? 'sessionToken' : null,
      ].filter((field): field is string => field !== null);
      console.error('[native-runtime] handshake rejected', {
        pluginId: this.options.pluginId,
        generation: this.options.generation,
        rejectedFields,
      });
      socket.write(
        frameBytes({
          version: 1,
          type: 'response',
          id: message.id ?? 'handshake',
          ok: false,
          error: {
            code: 'NATIVE_RUNTIME_HANDSHAKE_REJECTED',
            message: 'Native runtime handshake rejected',
            retryable: false,
          },
        })
      );
      socket.destroy();
      return false;
    }
    this.authenticated = true;
    this.options.onAuthenticated?.();
    socket.write(frameBytes({ version: 1, type: 'response', id: message.id, ok: true }));
    return true;
  }

  private listen(server: net.Server, portOrPath: string | number, host?: string) {
    return new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      if (typeof portOrPath === 'number') server.listen(portOrPath, host);
      else server.listen(portOrPath);
    });
  }
}
