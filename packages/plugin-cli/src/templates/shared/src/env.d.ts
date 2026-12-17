import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';

declare global {
  interface Window {
    pluginAPI?: PluginRuntimeApi;
  }
}
