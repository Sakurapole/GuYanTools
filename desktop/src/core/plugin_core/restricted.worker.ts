import variant from '@jitl/quickjs-singlefile-browser-release-sync';
import { isPluginLogLevel } from '@/contracts/plugin_runtime_logs';
import { workerConsole } from './worker_console';
import { newQuickJSWASMModuleFromVariant, type QuickJSHandle } from 'quickjs-emscripten-core';
import {
  EXECUTION_PROTOCOL,
  WORKER_RPC_TIMEOUT_MS,
  type WorkerBootstrap,
  type WorkerInbound,
} from '@/contracts/plugin_execution';

declare const __RESTRICTED_GUEST__: string;

self.onmessage = async ({ ports: [port], data }: MessageEvent<WorkerBootstrap>) => {
  self.onmessage = null;
  if (!port || data.protocol !== EXECUTION_PROTOCOL) throw new Error('RUNTIME_INCOMPATIBLE');
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  const log = workerConsole(port.postMessage.bind(port));
  let stopped = false;
  function stop(failed: boolean) {
    if (stopped) return;
    stopped = true;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    if (failed) port.postMessage({ type: 'failure', code: 'PLUGIN_ACTIVATION_FAILED' });
    port.close();
    self.close();
  }
  async function run() {
    const module = await newQuickJSWASMModuleFromVariant(variant);
    const runtime = module.newRuntime();
    runtime.setMemoryLimit(64 * 1024 * 1024);
    runtime.setMaxStackSize(512 * 1024);
    let deadline = performance.now() + 5000;
    runtime.setInterruptHandler(() => performance.now() > deadline);
    const vm = runtime.newContext();
    function expose(name: string, fn: (...args: QuickJSHandle[]) => QuickJSHandle | void) {
      const handle = vm.newFunction(name, fn);
      vm.setProp(vm.global, name, handle);
      handle.dispose();
    }
    let calls = 0;
    expose('sendConsole', (level, message) => {
      const value = vm.getString(level);
      if (isPluginLogLevel(value)) log(value, vm.getString(message));
    });
    expose('sendRequest', (json) => {
      const raw = vm.getString(json);
      if (raw === 'failure') return stop(true);
      if (++calls > 128 || raw.length > 1024 * 1024) throw new Error('QUOTA_EXCEEDED');
      const { channel, args, request } = JSON.parse(raw);
      port.postMessage({
        type: 'invoke',
        channel,
        args,
        request,
        deadline: Date.now() + WORKER_RPC_TIMEOUT_MS,
      });
    });
    expose('resolveUrl', (value, base) => {
      const url = new URL(
        vm.getString(value),
        base && vm.typeof(base) === 'string' ? vm.getString(base) : undefined
      );
      const {
        href,
        origin,
        protocol,
        host,
        hostname,
        port,
        pathname,
        search,
        hash,
        username,
        password,
      } = url;
      return vm.newString(
        JSON.stringify({
          href,
          origin,
          protocol,
          host,
          hostname,
          port,
          pathname,
          search,
          hash,
          username,
          password,
        })
      );
    });
    expose('scheduleTimer', (key, ms) => {
      const id = vm.getNumber(key);
      if (timers.size >= 128 || timers.has(id) || !Number.isSafeInteger(id))
        throw new Error('QUOTA_EXCEEDED');
      timers.set(
        id,
        setTimeout(
          () => {
            timers.delete(id);
            deliver({ type: 'timer', id });
          },
          Math.max(4, vm.getNumber(ms) || 0)
        )
      );
    });
    expose('cancelTimer', (key) => {
      const id = vm.getNumber(key);
      clearTimeout(timers.get(id));
      timers.delete(id);
    });
    vm.unwrapResult(vm.evalCode(__RESTRICTED_GUEST__, 'platform.js', { type: 'global' })).dispose();
    const bridge = vm.getProp(vm.global, 'guest');
    const receive = vm.getProp(bridge, 'receive');
    const start = vm.getProp(bridge, 'start');
    bridge.dispose();
    function call(fn: QuickJSHandle, payload: unknown, ...args: QuickJSHandle[]) {
      const json = vm.newString(JSON.stringify(payload));
      try {
        vm.unwrapResult(vm.callFunction(fn, vm.undefined, ...args, json)).dispose();
        while (vm.unwrapResult(runtime.executePendingJobs(128)) === 128) {
          if (performance.now() > deadline) throw new Error('QUOTA_EXCEEDED');
        }
      } finally {
        json.dispose();
      }
    }
    function deliver(message: WorkerInbound | { type: 'timer'; id: number }) {
      if (stopped) return;
      calls = 0;
      deadline = performance.now() + 1500;
      try {
        if (message.type === 'ping') port.postMessage({ type: 'pong', id: message.id });
        else call(receive, message);
        if (message.type === 'stop') stop(false);
      } catch {
        stop(true);
      }
    }
    // No module loader is registered. Only the supplied, self-contained Worker is evaluated.
    const exports = vm.unwrapResult(vm.evalCode(data.source, 'plugin.mjs', { type: 'module' }));
    const activate = vm.getProp(exports, 'activate');
    if (vm.typeof(activate) !== 'function') throw new Error('Missing activate');
    port.onmessage = ({ data }: MessageEvent<WorkerInbound>) => deliver(data);
    call(start, data.context, activate);
    activate.dispose();
    exports.dispose();
    start.dispose();
  }
  await run().catch(() => stop(true));
};
