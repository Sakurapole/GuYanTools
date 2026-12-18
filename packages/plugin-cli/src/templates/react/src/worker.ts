import type { PooledPluginActivation } from '@guyantools/plugin-sdk';
import { createPage } from './ui/main';

export const activate: PooledPluginActivation = async (api, _context, signal) => {
  if (signal.aborted) return;
  const revisions = new Map<string, number>();
  const off = api.remoteUI.onMessage((message) => {
    const { sessionId } = message;
    if (message.type === 'dispose') {
      revisions.delete(sessionId);
      return;
    }
    let revision = 1;
    if (message.type === 'mount') {
      if (message.version !== 1 || message.widgetId !== 'page:main') return;
    } else if (message.type === 'resync' && revisions.has(sessionId)) {
      revision = Math.max(revisions.get(sessionId)!, message.revision) + 1;
    } else return;
    revisions.set(sessionId, revision);
    void api.remoteUI
      .send({ type: 'snapshot', sessionId, revision, root: createPage() })
      .catch((error) => {
        if (revisions.has(sessionId)) console.error(error);
      });
  });
  signal.addEventListener(
    'abort',
    () => {
      off();
      revisions.clear();
    },
    { once: true }
  );
  await api.lifecycle.ready();
};
