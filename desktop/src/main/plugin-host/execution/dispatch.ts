import type { PluginPermission, PluginRuntimeContext } from '@/contracts/plugin_host';
import { PluginContextGuard } from '../context_guard';
import { PluginApiError, normalizePluginError } from '../plugin_api_error';
import type { ExecutionEndpoint } from './registry';

export type RuntimeRoutes = Record<
  string,
  {
    permission?: PluginPermission | PluginPermission[];
    handler: (event: { sender: ExecutionEndpoint }, ...args: any[]) => unknown;
  }
>;

export function requireTopFrame(event: Electron.IpcMainInvokeEvent) {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame)
    throw new PluginApiError('PERMISSION_DENIED', 'REMOTE_FRAME_DENIED');
}

/** Use identical runtime routes and guards on both transports. Host management never enters this table. */
export function createRuntimeDispatch(
  routes: RuntimeRoutes,
  contextFor: (senderId: number) => PluginRuntimeContext,
  guard: PluginContextGuard
) {
  const dispatch = async (sender: ExecutionEndpoint, channel: string, args: unknown[]) => {
    if (!Object.hasOwn(routes, channel))
      throw new PluginApiError('PERMISSION_DENIED', 'UNKNOWN_RUNTIME_ROUTE');
    const route = routes[channel];
    const context = contextFor(sender.id);
    if (route.permission) {
      const permissions = Array.isArray(route.permission) ? route.permission : [route.permission];
      for (const permission of permissions) guard.requirePermission(context, permission);
    }
    const recheck = () => {
      // A WebContents ID may be rebound while the service is awaiting its result.
      if (contextFor(sender.id) !== context)
        throw new PluginApiError('STALE_CONTEXT', 'STALE_CONTEXT');
    };
    let result: unknown;
    try {
      result = await route.handler({ sender }, ...args);
    } catch (error) {
      recheck();
      throw normalizePluginError(error);
    }
    recheck();
    return result;
  };
  const physical =
    (channel: string) =>
    async (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => {
      requireTopFrame(event);
      try {
        const result = await dispatch(event.sender, channel, args);
        requireTopFrame(event);
        return result;
      } catch (error) {
        const { code, message } = normalizePluginError(error);
        throw new Error(code + ': ' + message);
      }
    };
  return { dispatch, physical };
}
