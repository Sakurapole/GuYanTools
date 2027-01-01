import { describe, expect, it, vi } from 'vitest';
import type { NativeRuntimeHandle } from '@/main/native-runtime/manager';
import type { NativeRuntimeState } from '@/contracts/native_runtime';
import { DesktopNativeWindows } from './desktop_native_windows';

function windowHandle(pluginId: string, initial: NativeRuntimeState = 'visible') {
  let state = initial;
  const invoke = vi.fn<NativeRuntimeHandle['invoke']>().mockResolvedValue({ accepted: true });
  const runtime: NativeRuntimeHandle = {
    pluginId,
    generation: 2,
    summary: () => ({ pluginId, generation: 2, state, backend: 'slint' }),
    setVisible: (visible) => {
      state = visible ? 'visible' : 'hidden';
    },
    invoke,
    send: vi.fn(),
    stop: vi.fn(),
  };
  return { runtime, invoke };
}

describe('native desktop double click', () => {
  it('only restores a visible and authorized component hidden by this gesture', async () => {
    const lyrics = windowHandle('lyrics');
    const hidden = windowHandle('notes', 'hidden');
    const ready = windowHandle('data', 'ready');
    const tool = windowHandle('tool');
    const windows = new DesktopNativeWindows((handle) => handle !== tool.runtime);
    const handles = [lyrics, hidden, ready, tool].map((item) => item.runtime);
    windows.setBlank(true, handles);
    windows.setBlank(true, handles);
    await vi.waitFor(() => expect(lyrics.runtime.summary().state).toBe('hidden'));
    windows.setBlank(false);
    await vi.waitFor(() => expect(lyrics.runtime.summary().state).toBe('visible'));
    expect(lyrics.invoke.mock.calls).toEqual([
      ['runtime.window.action', { action: 'hide' }],
      ['runtime.window.action', { action: 'show' }],
    ]);
    for (const other of [hidden, ready, tool]) expect(other.invoke).not.toHaveBeenCalled();
  });

  it('waits for a pending hide before showing again', async () => {
    const { runtime, invoke } = windowHandle('lyrics');
    let done!: () => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = () => resolve({ accepted: true });
        })
    );
    const windows = new DesktopNativeWindows(() => true);
    windows.setBlank(true, [runtime]);
    windows.setBlank(false);
    expect(invoke).toHaveBeenCalledTimes(1);
    done();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(runtime.summary().state).toBe('visible');
  });

  it('ignores a late reply after replacement or an explicit window action', async () => {
    const old = windowHandle('old');
    const manual = windowHandle('manual');
    let active = true;
    const windows = new DesktopNativeWindows((h) => h !== old.runtime || active);
    windows.setBlank(true, [old.runtime, manual.runtime]);
    active = false;
    windows.forget(manual.runtime.pluginId);
    await Promise.resolve();
    windows.setBlank(false);
    for (const { runtime, invoke } of [old, manual]) {
      expect(runtime.summary().state).toBe('visible');
      expect(invoke).toHaveBeenCalledTimes(1);
    }
  });

  it('does not restore after rejection, permission loss or host shutdown', async () => {
    const denied = windowHandle('denied');
    const closed = windowHandle('closed');
    const revoked = windowHandle('revoked');
    const stopped = windowHandle('stopped');
    let authorized = true;
    denied.invoke.mockResolvedValue({ accepted: false });
    closed.invoke.mockRejectedValue(new Error('closed'));
    const windows = new DesktopNativeWindows(() => authorized);
    windows.setBlank(true, [denied.runtime, closed.runtime, revoked.runtime]);
    await vi.waitFor(() => expect(revoked.runtime.summary().state).toBe('hidden'));
    authorized = false;
    windows.setBlank(false);
    authorized = true;
    windows.setBlank(true, [stopped.runtime]);
    windows.clear();
    await Promise.resolve();
    windows.setBlank(false);
    for (const w of [denied, closed, revoked, stopped]) expect(w.invoke).toHaveBeenCalledTimes(1);
  });
});
