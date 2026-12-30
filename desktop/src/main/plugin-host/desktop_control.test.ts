import { expect, it, vi } from 'vitest';
import type { NativeRuntimeHandle } from '@/main/native-runtime/manager';
import { invokePanel, panelRequest } from './desktop_control';

it('does not allow channels, undeclared actions or oversized changes into the controller', () => {
  const safe = { generation: 4, revision: 0 };
  for (const input of [
    null,
    [] as unknown[],
    { op: 'desktop.web.v1' },
    { op: 'wait', revision: -1, generation: 4 },
    { op: 'read', start: 1 },
    { op: 'items', ...safe, offset: -1, search: '' },
    { op: 'apply', ...safe, action: { key: 'desktop.web.v1' } },
    { op: 'apply', ...safe, action: { key: 'reconnect-extension', card: 4 } },
    {
      op: 'apply',
      ...safe,
      action: { key: 'reconnect-extension', card: 4, confirmed: true, text: 'other' },
    },
    { op: 'apply', ...safe, action: { key: 'add-extension', text: '../other' } },
    {
      op: 'apply',
      ...safe,
      action: { key: 'extension-action', card: 2, text: 'next', commandId: 'other' },
    },
    { op: 'apply', ...safe, action: { key: 'add-wallpaper' } },
    { op: 'apply', ...safe, action: { key: 'rename', text: 'z'.repeat(600000) } },
    { op: 'apply', ...safe, action: { key: 'rename', text: 'a', note: 'wrong operation' } },
    { op: 'apply', ...safe, action: { key: 'save-card', card: 1, text: ' ' } },
    {
      op: 'apply',
      ...safe,
      action: { key: 'save-card', card: 1, text: 'a', note: '字'.repeat(1501) },
    },
  ]) {
    expect(() => panelRequest(input)).toThrow('DESKTOP_INPUT_INVALID');
  }
  const edit = {
    op: 'apply',
    ...safe,
    action: { key: 'save-card', card: 2, text: '会议', note: '📅'.repeat(1500) },
  };
  expect(panelRequest(edit)).toEqual(edit);
  const reconnect = {
    op: 'apply',
    ...safe,
    action: { key: 'reconnect-extension', card: 4, confirmed: true },
  };
  expect(panelRequest(reconnect)).toEqual(reconnect);
  expect(panelRequest({ op: 'read', start: true, channel: 'other', hwnd: 14 })).toEqual({
    op: 'read',
    start: true,
  });
});
it('only accepts bounded per-box display actions with an explicit target', () => {
  const apply = (action: unknown) =>
    panelRequest({ op: 'apply', generation: 2, revision: 1, action });
  for (const key of ['box-view', 'box-order', 'box-click-through']) {
    const value = key === 'box-order' ? 5 : 1;
    const action = { key, value, card: 12 };
    expect(apply(action)).toMatchObject({ action });
    expect(apply({ ...action, value: 0 })).toMatchObject({ action: { value: 0 } });
    for (const bad of [
      { key, value },
      { key, card: 1 },
      { ...action, card: 0 },
      { ...action, value: 0.5 },
      { ...action, value: value + 1 },
      { ...action, value: -1 },
      { ...action, text: 'extra' },
    ])
      expect(() => apply(bad)).toThrow('DESKTOP_INPUT_INVALID');
  }
});
it('normalizes custom RGB values and rejects alpha or unrelated fields', () => {
  const apply = (action: object) =>
    panelRequest({
      op: 'apply',
      generation: 2,
      revision: 1,
      action: { key: 'custom-color', ...action },
    });
  expect(apply({ text: ' #3af ' })).toMatchObject({ action: { text: '#33AAFF' } });
  expect(apply({ card: 2, text: '0123Ab' })).toMatchObject({
    action: { card: 2, text: '#0123AB' },
  });
  for (const action of [
    { text: '#aabbcc00' },
    { text: 'blue' },
    { text: '' },
    { text: 123 },
    { text: '#fff', card: 0 },
    { text: '#fff', value: 2 },
    { text: '#fff', note: 'x' },
  ])
    expect(() => apply(action)).toThrow('DESKTOP_INPUT_INVALID');
});

it('binds mutation to the active generation and rejects stale replies', async () => {
  const invoke = vi.fn().mockResolvedValue({ revision: 4, ready: true });
  const handle = { invoke, generation: 3 } as unknown as NativeRuntimeHandle;
  await expect(invokePanel(handle, { op: 'wait', revision: 3, generation: 2 })).rejects.toThrow(
    'DESKTOP_STALE'
  );
  expect(invoke).not.toHaveBeenCalled();
  await expect(invokePanel(handle, { op: 'read', start: true })).resolves.toMatchObject({
    generation: 3,
    revision: 4,
  });
  expect(invoke).toHaveBeenCalledWith(
    'runtime.command.invoke',
    { commandId: 'desktop.control.v1', payload: { op: 'read' }, awaitResult: true },
    9000
  );
  invoke.mockResolvedValueOnce({ error: 'DESKTOP_CONFIRM_REQUIRED' });
  await expect(
    invokePanel(handle, { op: 'apply', generation: 3, revision: 4, action: { key: 'move' } })
  ).rejects.toThrow('DESKTOP_CONFIRM_REQUIRED');
  invoke.mockResolvedValueOnce({ accepted: true });
  await expect(invokePanel(handle, { op: 'read' })).rejects.toThrow('DESKTOP_INVALID_REPLY');
});
