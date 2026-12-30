import { app, MessageChannelMain, WebContentsView } from 'electron';
import { randomUUID } from 'node:crypto';
import type { ExecutionIdentity, ExecutionEndpoint } from '../execution/registry';
import { stale } from '../execution/registry';
import type { PoolSlot } from './types';
import {
  MAX_PENDING_WORKER_CALLS,
  WORKER_RPC_TIMEOUT_MS,
  PLUGIN_PROCESS_RPC_TIMEOUT_MS,
  validWorkerRequest,
  type WorkerInbound,
} from '@/contracts/plugin_execution';
import { PluginApiError } from '../plugin_api_error';
import { MAX_PLUGIN_LOG_MESSAGE, isPluginLogLevel } from '@/contracts/plugin_runtime_logs';
import type { PluginLogSink } from '../runtime_logs';

export type RouteWorker = (
  endpoint: ExecutionEndpoint,
  channel: string,
  args: unknown[]
) => Promise<unknown>;
export interface WorkerConnection extends ExecutionEndpoint {
  readonly busy: boolean;
  close(): void;
  probe(signal: AbortSignal): Promise<boolean>;
}
const shell =
  "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'\"><title>gt-pool</title>";

/** One fixed, opaque-origin shell per approved cohort slot. No plugin document, file URL or user path. */
export class BrokerSlot implements PoolSlot {
  private readonly view: WebContentsView;
  private closed = false;
  private readonly connections = new Map<number, WorkerConnection>();
  constructor(
    readonly id: string,
    preload: string,
    failed: () => void,
    workerFailed: (id: number) => void,
    readonly restricted = false
  ) {
    this.view = new WebContentsView({
      webPreferences: {
        preload,
        additionalArguments: ['--gt-pool-broker'],
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        webviewTag: false,
        backgroundThrottling: false,
        partition: 'gt-pool-' + randomUUID(),
      },
    });
    const wc = this.view.webContents;
    wc.session.setPermissionRequestHandler((_, __, respond) => respond(false));
    wc.session.setPermissionCheckHandler(() => false);
    wc.session.webRequest.onBeforeRequest((request, done) =>
      done({ cancel: !request.url.startsWith('data:') && !request.url.startsWith('blob:') })
    );
    wc.session.on('will-download', (e) => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('will-attach-webview', (e) => e.preventDefault());
    wc.ipc.on('plugin-pool:failed', (event, key) => {
      if (event.senderFrame === wc.mainFrame && this.connections.has(key)) workerFailed(key);
    });
    const lost = () => {
      if (!this.closed) {
        this.closed = true;
        failed();
      }
    };
    wc.once('destroyed', lost);
    wc.once('render-process-gone', lost);
  }
  async open(signal: AbortSignal) {
    const stop = () => this.close();
    signal.throwIfAborted();
    signal.addEventListener('abort', stop, { once: true });
    try {
      await this.view.webContents.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(
            this.restricted
              ? shell.replace('script-src blob:', "script-src blob: 'wasm-unsafe-eval'")
              : shell
          )
      );
      signal.throwIfAborted();
      return this;
    } catch (e) {
      this.close();
      throw e;
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }
  get pid() {
    return this.live ? this.view.webContents.getOSProcessId() : 0;
  }
  get live() {
    return !this.closed && !this.view.webContents.isDestroyed();
  }
  sample() {
    const pid = this.pid;
    const stat = app.getAppMetrics().find((row) => row.pid === pid);
    return {
      cpuPercent: stat?.cpu.percentCPUUsage,
      privateMiB: stat?.memory.privateBytes == null ? undefined : stat.memory.privateBytes / 1024,
    };
  }
  bind(
    identity: ExecutionIdentity,
    source: string,
    dispatch: RouteWorker,
    onFault: (reason: string) => void,
    log?: PluginLogSink
  ) {
    const { port1, port2 } = new MessageChannelMain();
    const id = identity.id;
    let closed = false,
      sequence = 0,
      inflight = 0;
    const slots = this.connections;
    const probes = new Map<string, (live: boolean) => void>();
    const live = () => this.live && !closed && slots.get(id) === endpoint;
    const post = (message: WorkerInbound) => {
      if (!live()) throw stale();
      port1.postMessage(message);
    };
    const endpoint: WorkerConnection = {
      id,
      get busy() {
        return inflight > 0;
      },
      send: (channel, payload) => post({ type: 'notify', channel, payload }),
      isDestroyed: () => !live(),
      getOSProcessId: () => this.pid,
      probe: (signal) =>
        new Promise((resolve) => {
          if (signal.aborted || !live()) return resolve(false);
          const key = randomUUID();
          const finish = (ok: boolean) => {
            signal.removeEventListener('abort', cancel);
            probes.delete(key);
            resolve(ok);
          };
          const cancel = () => finish(false);
          probes.set(key, finish);
          signal.addEventListener('abort', cancel, { once: true });
          post({ type: 'ping', id: key });
        }),
      close: () => {
        if (closed) return;
        closed = true;
        slots.delete(id);
        for (const finish of probes.values()) finish(false);
        probes.clear();
        try {
          port1.postMessage({ type: 'stop' });
          if (this.live) this.view.webContents.send('plugin-pool:stop', id);
        } finally {
          port1.close();
        }
      },
    };
    const receive = async ({ data, ports }: Electron.MessageEvent) => {
      if (!live()) return;
      if (ports?.length) {
        for (const p of ports) p.close();
        onFault('INVALID_TRANSFER');
        return;
      }
      if (data?.type === 'pong') {
        probes.get(data.id)?.(true);
        return;
      }
      if (data?.type === 'failure') {
        onFault('PLUGIN_ACTIVATION_FAILED');
        return;
      }
      if (data?.type === 'console') {
        if (isPluginLogLevel(data.level) && typeof data.message === 'string' &&
            data.message.length <= MAX_PLUGIN_LOG_MESSAGE) {
          log?.(data.level, data.message);
        }
        return;
      }
      if (!validWorkerRequest(data, sequence)) {
        onFault('INVALID_REQUEST');
        return;
      }
      const request = (sequence = data.request);
      const timeout =
        data.channel === 'plugin-runtime:process:run'
          ? PLUGIN_PROCESS_RPC_TIMEOUT_MS
          : WORKER_RPC_TIMEOUT_MS;
      const deadline = Math.min(data.deadline, Date.now() + timeout);
      if (inflight >= MAX_PENDING_WORKER_CALLS || deadline <= Date.now()) {
        post({
          type: 'reply',
          request,
          ok: false,
          error: inflight >= MAX_PENDING_WORKER_CALLS ? 'QUOTA_EXCEEDED' : 'STALE_CONTEXT',
          retryable: false,
        });
        return;
      }
      inflight++;
      try {
        const result = await dispatch(endpoint, data.channel, data.args);
        if (live() && Date.now() < deadline) post({ type: 'reply', request, ok: true, result });
      } catch (error) {
        const code = error instanceof PluginApiError ? error.code : 'TOOL_FAILED';
        if (live() && Date.now() < deadline)
          post({
            type: 'reply',
            request,
            ok: false,
            error: code,
            retryable: error instanceof PluginApiError && error.retryable,
          });
      } finally {
        inflight--;
      }
    };
    slots.set(id, endpoint);
    port1.on('message', (message) => {
      void receive(message).catch(() => {
        if (live()) onFault('TRANSPORT_FAILED');
      });
    });
    port1.once('close', () => {
      if (live()) onFault('PORT_CLOSED');
    });
    port1.start();
    try {
      this.view.webContents.postMessage(
        'plugin-pool:bind',
        { id, context: identity.context, source, restricted: this.restricted },
        [port2]
      );
    } catch (error) {
      endpoint.close();
      throw error;
    }
    return endpoint;
  }
  close() {
    this.closed = true;
    for (const connection of this.connections.values()) connection.close();
    const wc = this.view.webContents;
    if (!wc.isDestroyed()) wc.close();
  }
}
