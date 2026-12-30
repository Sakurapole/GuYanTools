import type { PluginCommandRouter } from '../plugin-host/command_router';
import type { BrowserActionEntry } from '@guyantools/plugin-sdk';

export interface BrowserContext {
  pageUrl?: string;
  pageTitle?: string;
  selectionText?: string;
  linkUrl?: string;
}

export async function dispatchBrowserAction(
  router: PluginCommandRouter,
  action: BrowserActionEntry,
  context: BrowserContext
) {
  const payload = Object.fromEntries(
    action.fields
      .filter((field) => context[field as keyof BrowserContext] !== undefined)
      .map((field) => [field, context[field as keyof BrowserContext]])
  );
  return router.execute(action.pluginId, action.commandId, payload, { source: 'browser' });
}
