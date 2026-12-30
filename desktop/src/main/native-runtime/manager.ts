import type {
  NativeRuntimeHandleSummary,
  NativeRuntimeManifest,
  NativeRuntimeMessage,
  NativeRuntimeState,
} from '@/contracts/native_runtime';
import { randomUUID } from 'node:crypto';
import { PLUGIN_UI_TOKENS_VERSION } from '@/main/plugin-host/theme_bridge';

export interface NativeRuntimeProcess {
  pid?: number;
  send(message: NativeRuntimeMessage): void;
  kill(): void;
  onExit(listener: (code: number | null) => void): () => void;
  onMessage(listener: (message: NativeRuntimeMessage) => void): () => void;
  waitForReady?: () => Promise<void>;
}

export interface NativeRuntimeLaunchContext {
  pluginId: string;
  generation: number;
  manifest: NativeRuntimeManifest;
  rootPath?: string;
  resolvedEntryPath?: string;
}

export interface NativeRuntimeManagerOptions {
  createProcess: (context: NativeRuntimeLaunchContext) => Promise<NativeRuntimeProcess>;
  handshakeTimeoutMs?: number;
  onChanged?: () => void;
  onRemoved?: (pluginId: string) => void;
  onEvent?: (pluginId: string, message: NativeRuntimeMessage) => void | Promise<void>;
  onUnexpectedExit?: (pluginId: string, generation: number) => void;
  onRequest?: (pluginId: string, message: NativeRuntimeMessage) => Promise<unknown>;
}

export interface NativeRuntimeHandle {
  readonly pluginId: string;
  readonly generation: number;
  summary(): NativeRuntimeHandleSummary;
  send(message: NativeRuntimeMessage): void;
  invoke(channel: string, payload?: unknown, timeoutMs?: number): Promise<unknown>;
  setVisible(visible: boolean): void;
  stop(reason: string): Promise<void>;
}

const ALLOWED_TRANSITIONS: Record<NativeRuntimeState, NativeRuntimeState[]> = {
  starting: ['handshaking', 'draining', 'crashed', 'stopped'],
  handshaking: ['ready', 'draining', 'crashed', 'stopped'],
  ready: ['visible', 'hidden', 'draining', 'crashed', 'stopped'],
  visible: ['hidden', 'draining', 'crashed', 'stopped'],
  hidden: ['visible', 'draining', 'crashed', 'stopped'],
  draining: ['stopped', 'crashed'],
  stopped: [],
  crashed: [],
  disabled: [],
};

class RuntimeHandle implements NativeRuntimeHandle {
  private state: NativeRuntimeState = 'starting';
  private detachExit: (() => void) | null = null;
  private detachMessage: (() => void) | null = null;
  private stopping?: Promise<void>;
  private finishExitWait?: () => void;
  private readonly pending = new Map<string, {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }>();

  constructor(
    private readonly manager: NativeRuntimeManager,
    readonly pluginId: string,
    readonly generation: number,
    private readonly manifest: NativeRuntimeManifest,
    private readonly process: NativeRuntimeProcess
  ) {
    this.detachExit = process.onExit((code) => {
      this.finishExitWait?.();
      this.rejectPending(new Error(`NATIVE_RUNTIME_UNAVAILABLE: ${code ?? 'terminated'}`));
      // Closing the last tool window normally ends its process. Session overlays still need recovery.
      const closedWindow =
        code === 0 &&
        (this.state === 'ready' || this.state === 'visible' || this.state === 'hidden') &&
        this.manifest.windows.every(({ role }) => role !== 'overlay');
      if (closedWindow || this.state === 'draining' || this.state === 'stopped') {
        this.transition('stopped');
      } else {
        this.transition('crashed');
        if (this.manager.get(this.pluginId) === this) this.manager.notifyUnexpectedExit(this.pluginId, this.generation);
      }
      this.manager.removeIfCurrent(this, code);
    });
  }

  setVisible(visible: boolean) {
    this.transition(visible ? 'visible' : 'hidden');
  }

  summary(): NativeRuntimeHandleSummary {
    return {
      pluginId: this.pluginId,
      generation: this.generation,
      backend: this.manifest.backend,
      state: this.state,
      ...(this.process.pid === undefined ? {} : { pid: this.process.pid }),
    };
  }

  send(message: NativeRuntimeMessage) {
    if (this.state === 'stopped' || this.state === 'crashed' || this.state === 'disabled') {
      throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
    }
    this.process.send(message);
  }

  invoke(channel: string, payload?: unknown, timeoutMs = 10_000) {
    const id = `${this.generation}:${randomUUID()}`;
    const request: NativeRuntimeMessage = { version: 1, type: 'request', id, channel, payload };
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`NATIVE_RUNTIME_REQUEST_TIMEOUT: ${channel}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send(request);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  stop(_reason: string) {
    return this.stopping ??= this.stopProcess();
  }

  private async stopProcess() {
    if (this.state === 'stopped' || this.state === 'crashed') return;
    // Floating, always-on-top widgets do not bind to the desktop shell.
    const closeDesktop =
      this.manifest.windows.some(({ role, alwaysOnTop }) => role === 'desktop-widget' && !alwaysOnTop) &&
      ['ready', 'visible', 'hidden'].includes(this.state);
    this.transition('draining');
    if (closeDesktop) {
      // The SDK acknowledges queueing a close request before the UI thread
      // saves state and releases its windows. Wait for the process to exit.
      try {
        const reply = await this.invoke('runtime.window.action', { action: 'close' }, 500);
        if ((reply as { accepted?: boolean } | null)?.accepted && this.state === 'draining') {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 1500);
            this.finishExitWait = () => {
              clearTimeout(timer);
              resolve();
            };
          });
        }
      } catch {
        // A dead or unresponsive transport still needs bounded cleanup.
      }
      this.finishExitWait = undefined;
    }
    if (this.state === 'draining') {
      this.process.kill();
      this.transition('stopped');
    }
    this.rejectPending(new Error('NATIVE_RUNTIME_STOPPED'));
    this.detachExit?.();
    this.detachExit = null;
    this.detachMessage?.();
    this.detachMessage = null;
  }

  async prepare() {
    this.transition('handshaking');
    this.detachMessage = this.process.onMessage((message) => {
      if (this.manager.get(this.pluginId) !== this) return;
      if (this.state === 'draining' && message.type !== 'response') {
        if (message.type !== 'request' ||
          !['storage.set', 'storage.delete', 'shortcuts.unregister'].includes(message.channel ?? '')) return;
      }
      this.handleMessage(message);
    });
    await this.process.waitForReady?.();
    this.transition('ready');
  }

  private handleMessage(message: NativeRuntimeMessage) {
    if (message.type === 'response' && message.id) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.ok) pending.resolve(message.payload);
      else pending.reject(new Error(message.error?.code ?? 'NATIVE_RUNTIME_REQUEST_FAILED'));
      return;
    }
    if (message.type === 'event') {
      void this.manager.notifyEvent(this.pluginId, message);
      return;
    }
    if (message.type === 'request' && message.id) {
      void this.manager.handleRequest(this.pluginId, message).then(
        (payload) => {
          this.send({ version: 1, type: 'response', id: message.id, ok: true, payload });
        },
        (error: unknown) => {
          console.error('[native-runtime] request rejected', {
            pluginId: this.pluginId,
            generation: this.generation,
            id: message.id,
            channel: message.channel,
            error: error instanceof Error ? error.message : String(error),
          });
          this.send({
            version: 1,
            type: 'response',
            id: message.id,
            ok: false,
            error: {
              code: error instanceof Error && error.message.startsWith('NATIVE_')
                ? error.message.split(':')[0]
                : 'NATIVE_RUNTIME_REQUEST_FAILED',
              message: error instanceof Error ? error.message.slice(0, 1000) : 'Native request failed',
              retryable: isRetryableNativeRequestError(error),
            },
          });
        }
      ).catch((): void => {});
    }
  }

  private rejectPending(error: Error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private transition(next: NativeRuntimeState) {
    if (this.state === next) return;
    if (!ALLOWED_TRANSITIONS[this.state].includes(next)) {
      throw new Error(`NATIVE_RUNTIME_STATE_INVALID: ${this.state}->${next}`);
    }
    this.state = next;
    this.manager.changed();
  }
}

function isRetryableNativeRequestError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /NATIVE_RUNTIME_(REQUEST_FAILED|UNAVAILABLE|DISCONNECTED|TIMEOUT)|SCREENSHOT_(HOST_DISCONNECTED|CAPTURE_FAILED|OCR_UNAVAILABLE)/.test(message);
}

export class NativeRuntimeManager {
  private readonly runtimes = new Map<string, RuntimeHandle>();
  private readonly handshakeTimeoutMs: number;
  private readonly launches = new Map<string, number>();

  changed() {
    this.options.onChanged?.();
  }

  constructor(private readonly options: NativeRuntimeManagerOptions) {
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 10_000;
  }

  async start(
    pluginId: string,
    manifest: NativeRuntimeManifest,
    generation: number,
    rootPath?: string,
    resolvedEntryPath?: string
  ) {
    const runtimeMajor = Number(manifest.tokensVersion.split('.')[0]);
    const hostMajor = Number(PLUGIN_UI_TOKENS_VERSION.split('.')[0]);
    if (!Number.isInteger(runtimeMajor) || runtimeMajor !== hostMajor) {
      throw new Error('NATIVE_RUNTIME_TOKENS_VERSION_UNSUPPORTED');
    }
    const previous = this.get(pluginId);
    this.launches.set(pluginId, generation);
    if (previous) {
      await previous.stop('replaced');
      this.removeIfCurrent(previous, null);
    }
    if (this.launches.get(pluginId) !== generation) throw new Error('NATIVE_RUNTIME_STOPPED');
    const process = await this.options.createProcess({
      pluginId,
      generation,
      manifest,
      rootPath,
      resolvedEntryPath,
    }).catch((error) => {
      if (this.launches.get(pluginId) === generation) this.launches.delete(pluginId);
      throw error;
    });
    if (this.launches.get(pluginId) !== generation) {
      process.kill();
      void process.waitForReady?.().catch((): void => {});
      throw new Error('NATIVE_RUNTIME_STOPPED');
    }
    this.launches.delete(pluginId);
    const handle = new RuntimeHandle(this, pluginId, generation, manifest, process);
    this.runtimes.set(pluginId, handle);
    try {
      await this.withTimeout(handle.prepare(), this.handshakeTimeoutMs);
      return handle;
    } catch (error) {
      await handle.stop('startup-failed').catch((): void => {});
      this.removeIfCurrent(handle, null);
      throw error;
    }
  }

  get(pluginId: string) {
    return this.runtimes.get(pluginId) ?? null;
  }

  list() {
    return [...this.runtimes.values()];
  }

  broadcast(channel: string, payload: unknown) {
    for (const runtime of this.runtimes.values()) {
      try {
        runtime.send({ version: 1, type: 'event', channel, payload });
      } catch {
        // The exit callback owns cleanup; a concurrent stop must not abort other broadcasts.
      }
    }
  }

  async stop(pluginId: string, reason: string) {
    this.launches.delete(pluginId);
    const handle = this.runtimes.get(pluginId);
    if (!handle) return;
    await handle.stop(reason);
    this.removeIfCurrent(handle, null);
  }

  async stopAll(reason: string) {
    this.launches.clear();
    await Promise.all([...this.runtimes.keys()].map((pluginId) => this.stop(pluginId, reason)));
  }

  invoke(pluginId: string, channel: string, payload?: unknown, timeoutMs = 10_000) {
    const runtime = this.runtimes.get(pluginId);
    if (!runtime) return Promise.reject(new Error('NATIVE_RUNTIME_UNAVAILABLE'));
    return runtime.invoke(channel, payload, timeoutMs);
  }

  notifyEvent(pluginId: string, message: NativeRuntimeMessage) {
    return this.options.onEvent?.(pluginId, message);
  }

  async handleRequest(pluginId: string, message: NativeRuntimeMessage) {
    if (!this.options.onRequest) throw new Error('NATIVE_RUNTIME_CHANNEL_UNSUPPORTED');
    return this.options.onRequest(pluginId, message);
  }

  removeIfCurrent(handle: RuntimeHandle, _code: number | null) {
    if (this.runtimes.get(handle.pluginId) !== handle) return;
    this.runtimes.delete(handle.pluginId);
    this.options.onRemoved?.(handle.pluginId);
    this.changed();
  }

  notifyUnexpectedExit(pluginId: string, generation: number) {
    this.options.onUnexpectedExit?.(pluginId, generation);
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('NATIVE_RUNTIME_HANDSHAKE_TIMEOUT')), timeoutMs);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        }
      );
    });
  }
}
