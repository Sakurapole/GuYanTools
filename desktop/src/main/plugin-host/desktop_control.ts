import {
  desktopFileOrders,
  desktopPanelKeys,
  normalizeDesktopColor,
  type DesktopRequest,
} from '@/contracts/desktop_widgets';
import type { NativeRuntimeHandle } from '@/main/native-runtime/manager';

function invalid(): never {
  throw new Error('DESKTOP_INPUT_INVALID');
}
const keys = new Set<string>(desktopPanelKeys);

// Only the main window can ask for these operations. The panel protocol never
// accepts a native channel name, file path, process or executable from the UI.
export function panelRequest(input: unknown): DesktopRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const q = input as DesktopRequest;
  if (Buffer.byteLength(JSON.stringify(q)) > 512 * 1024) return invalid();
  if (q.op === 'read') {
    if (q.start !== undefined && typeof q.start !== 'boolean') return invalid();
    return { op: q.op, start: q.start };
  }
  if (
    !Number.isSafeInteger(q.generation) ||
    q.generation < 1 ||
    !Number.isSafeInteger(q.revision) ||
    q.revision < 0 ||
    q.revision > 0xffffffff
  )
    return invalid();
  const version = { generation: q.generation, revision: q.revision };
  switch (q.op) {
    case 'cancel':
    case 'wait':
      return { ...version, op: q.op };
    case 'items':
    case 'transfers':
      if (!Number.isSafeInteger(q.offset) || q.offset < 0) return invalid();
      if (q.op === 'transfers') return { ...version, op: q.op, offset: q.offset };
      if (typeof q.search !== 'string' || q.search.length > 256) return invalid();
      return { ...version, op: q.op, offset: q.offset, search: q.search };
    case 'apply':
      if (!q.action || !keys.has(q.action.key)) return invalid();
      if (q.action.key === 'reconnect-extension') {
        const { key, card, confirmed } = q.action;
        if (
          confirmed !== true ||
          card === undefined ||
          !Number.isSafeInteger(card) ||
          card < 1 ||
          card > 1_000_000 ||
          Object.keys(q.action).some((field) => !['key', 'card', 'confirmed'].includes(field))
        )
          return invalid();
        return { ...version, op: 'apply', action: { key, card, confirmed } };
      }
      if (q.action.key === 'add-extension' || q.action.key === 'extension-action') {
        const { key, card, text } = q.action;
        const adding = key === 'add-extension';
        if (
          typeof text !== 'string' ||
          text.length > 320 ||
          (adding
            ? card !== undefined || !/^[a-z0-9][a-z0-9.-]*\/[a-z0-9][a-z0-9.-]{0,127}$/.test(text)
            : !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(text) ||
              card === undefined ||
              !Number.isSafeInteger(card) ||
              card < 1 ||
              card > 1_000_000) ||
          Object.keys(q.action).some((field) => !['key', 'card', 'text'].includes(field))
        )
          return invalid();
        return { ...version, op: 'apply', action: { key, text, ...(adding ? {} : { card }) } };
      }
      if (q.action.key === 'custom-color') {
        const { key, card, text } = q.action;
        const color = typeof text === 'string' && normalizeDesktopColor(text);
        if (
          !color ||
          (card !== undefined && (!Number.isSafeInteger(card) || card < 1 || card > 1_000_000)) ||
          Object.keys(q.action).some((field) => !['key', 'card', 'text'].includes(field))
        )
          return invalid();
        return { ...version, op: 'apply', action: { key, card, text: color } };
      }
      if (
        q.action.key === 'box-view' ||
        q.action.key === 'box-order' ||
        q.action.key === 'box-click-through'
      ) {
        const { key, card, value } = q.action;
        if (
          card === undefined ||
          !Number.isSafeInteger(card) ||
          card < 1 ||
          card > 1_000_000 ||
          value === undefined ||
          !Number.isInteger(value) ||
          value < 0 ||
          value > (key === 'box-order' ? desktopFileOrders.length : 1) ||
          Object.keys(q.action).some((field) => !['key', 'card', 'value'].includes(field))
        )
          return invalid();
        return { ...version, op: 'apply', action: { key, card, value } };
      }
      if (q.action.key === 'save-card') {
        const { card, text, note } = q.action;
        if (
          !Number.isSafeInteger(card) ||
          typeof text !== 'string' ||
          !text.trim() ||
          [...text].length > 32 ||
          (note !== undefined && (typeof note !== 'string' || [...note].length > 1500))
        )
          return invalid();
      } else if (q.action.note !== undefined) return invalid();
      return { ...version, op: 'apply', action: q.action };
    default:
      return invalid();
  }
}

export async function invokePanel(handle: NativeRuntimeHandle, request: DesktopRequest) {
  if (request.op !== 'read' && request.generation !== handle.generation)
    throw new Error('DESKTOP_STALE');
  const payload =
    request.op === 'read'
      ? { op: 'read' }
      : (({ generation: _generation, ...data }) => data)(request);
  const reply = (await handle.invoke(
    'runtime.command.invoke',
    {
      commandId: 'desktop.control.v1',
      awaitResult: true,
      payload,
    },
    9000
  )) as { revision?: number; error?: string } | undefined;
  if (typeof reply?.error === 'string') throw new Error(reply.error.slice(0, 200));
  if (!reply || !Number.isSafeInteger(reply.revision)) throw new Error('DESKTOP_INVALID_REPLY');
  return { ...reply, generation: handle.generation };
}
