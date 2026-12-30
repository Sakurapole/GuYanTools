import type { PluginRuntimeContext } from './plugin_host';
import type { PluginLogLevel } from './plugin_runtime_logs';

// Only the main process owns the binding. No identity, permission or slot field is accepted on RPC.
export const EXECUTION_PROTOCOL = 1;
export const WORKER_RPC_TIMEOUT_MS = 120_000;
export const PLUGIN_PROCESS_RPC_TIMEOUT_MS = 30 * 60 * 1000;
export const MAX_PENDING_WORKER_CALLS = 128;
export interface WorkerBootstrap {
  protocol: typeof EXECUTION_PROTOCOL;
  context: PluginRuntimeContext;
  source: string;
}
export interface WorkerInvocation {
  type: 'invoke';
  request: number;
  deadline: number;
  channel: string;
  args: unknown[];
}
export type WorkerOutbound =
  | WorkerInvocation
  | { type: 'console'; level: PluginLogLevel; message: string }
  | { type: 'pong'; id: string }
  | { type: 'failure'; code: 'PLUGIN_ACTIVATION_FAILED' };
export type WorkerInbound =
  | { type: 'stop' }
  | { type: 'ping'; id: string }
  | { type: 'notify'; channel: string; payload: unknown }
  | { type: 'reply'; request: number; ok: true; result: unknown }
  | { type: 'reply'; request: number; ok: false; error: string; retryable: boolean };

export function validWorkerRequest(input: unknown, sequence: number): input is WorkerInvocation {
  if (!input || typeof input !== 'object') return false;
  const request = input as WorkerInvocation;
  return (
    request.type === 'invoke' &&
    Number.isSafeInteger(request.request) &&
    request.request > sequence &&
    Number.isSafeInteger(request.deadline) &&
    typeof request.channel === 'string' &&
    request.channel.length <= 180 &&
    request.channel.startsWith('plugin-runtime:') &&
    Array.isArray(request.args) &&
    request.args.length <= 24 &&
    Object.keys(request).every((k) =>
      ['type', 'channel', 'request', 'args', 'deadline'].includes(k)
    )
  );
}
