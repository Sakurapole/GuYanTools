import type { PluginRuntimeApi, PluginRuntimeContext } from './contracts.js';

/** A pooled module exports activate. Signal aborts on cooperative suspension or unload. */
export type PooledPluginActivation = (
  api: PluginRuntimeApi,
  context: Readonly<PluginRuntimeContext>,
  signal: AbortSignal
) => void | Promise<void>;
