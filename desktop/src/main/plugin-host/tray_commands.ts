import {
  validTrayValue,
  type PluginTrayCard,
  type PluginTrayControl,
  type PluginTrayItem,
  type PluginTrayNode,
  type PluginTrayState,
  type PluginTrayValue,
} from '@guyantools/plugin-sdk';
import { PluginApiError } from './plugin_api_error';

interface TrayInvocation {
  commandId: string;
  payload?: Record<string, unknown>;
  card?: PluginTrayCard;
  read?: boolean;
}

/** Only the user-entered scalar crosses IPC. Command and constant arguments belong to the manifest. */
export function resolveTrayInvocation(
  items: PluginTrayNode[],
  id: string,
  value?: PluginTrayValue
): TrayInvocation | undefined {
  function action(item: PluginTrayItem | PluginTrayControl, card?: PluginTrayCard) {
    if (!validTrayValue(item, value))
      throw new PluginApiError('INVALID_INPUT', 'Invalid tray value');
    return {
      commandId: item.commandId,
      payload: value === undefined ? item.payload : { ...item.payload, value },
      card,
    };
  }
  for (const item of items) {
    if (item.kind === 'item' && item.id === id) return action(item);
    if (item.kind === 'submenu') {
      const nested = resolveTrayInvocation(item.items, id, value);
      if (nested) return nested;
    }
    if (item.kind === 'card') {
      if (item.id === id && item.stateCommandId && value === undefined)
        return { commandId: item.stateCommandId, card: item, read: true };
      const control = item.controls.find((control) => control.id === id);
      if (control) return action(control, item);
    }
  }
}

// Do not forward arbitrary plugin results, such as private settings, into the tray.
export function trayCommandState({ card, read }: TrayInvocation, result: unknown): PluginTrayState {
  const entries: [string, PluginTrayValue][] = [];
  if (card) {
    const state =
      result && typeof result === 'object' && !Array.isArray(result)
        ? (result as Record<string, unknown>)
        : {};
    for (const control of card.controls) {
      if (control.kind === 'action') continue;
      const value = Object.hasOwn(state, control.id) ? state[control.id] : undefined;
      if (validTrayValue(control, value)) entries.push([control.id, value as PluginTrayValue]);
      else if (read || Object.hasOwn(state, control.id))
        throw new PluginApiError('INVALID_INPUT', 'Invalid tray state');
    }
  }
  return Object.fromEntries(entries);
}
