import { ipcRenderer } from 'electron';
import { EXECUTION_PROTOCOL, type WorkerBootstrap } from '@/contracts/plugin_execution';
// Vite synthesizes the constructor for this resource query, not the source module.
// eslint-disable-next-line import/default
import ExecutionWorker from './execution.worker?worker&inline';
// eslint-disable-next-line import/default
import RestrictedWorker from './restricted.worker?worker&inline';

/** A pool document is platform-owned. It exposes no contextBridge or general IPC API. */
export function installPoolBroker() {
  const workers = new Map<number, Worker>();
  ipcRenderer.on('plugin-pool:bind', (event, input) => {
    const port = event.ports[0];
    if (!port || workers.has(input.id)) return;
    const worker = input.restricted ? new RestrictedWorker() : new ExecutionWorker();
    workers.set(input.id, worker);
    worker.onerror = (e) => {
      e.preventDefault();
      if (workers.get(input.id) !== worker) return;
      workers.delete(input.id);
      worker.terminate();
      ipcRenderer.send('plugin-pool:failed', input.id);
    };
    worker.postMessage(
      {
        protocol: EXECUTION_PROTOCOL,
        source: input.source,
        context: input.context,
      } satisfies WorkerBootstrap,
      [port]
    );
  });
  ipcRenderer.on('plugin-pool:stop', (_, id: number) => {
    const worker = workers.get(id);
    if (!worker) return;
    workers.delete(id);
    // Allow the bounded cooperative abort to run before terminating non-responsive code.
    setTimeout(() => worker.terminate(), 30);
  });
  window.addEventListener(
    'pagehide',
    () => {
      for (const w of workers.values()) w.terminate();
      workers.clear();
    },
    { once: true }
  );
}
