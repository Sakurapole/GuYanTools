import type { BrowserWindow } from 'electron';
import { expect, it, vi } from 'vitest';
import { applyWindowAppearance } from './window_appearance';

it('keeps liquid glass opaque and applies window opacity to acrylic and normal modes', () => {
  const calls = {
    setOpacity: vi.fn(),
    setBackgroundColor: vi.fn(),
    setBackgroundMaterial: vi.fn(),
  };
  const window = calls as unknown as BrowserWindow;
  applyWindowAppearance(window, 'dark', 0.58, 'liquid-glass');
  expect(calls.setOpacity).toHaveBeenLastCalledWith(1);
  expect(calls.setBackgroundColor).toHaveBeenLastCalledWith('#00000000');
  expect(calls.setBackgroundMaterial).toHaveBeenLastCalledWith('acrylic');
  for (const opacity of [0.55, 0.77, 1]) {
    applyWindowAppearance(window, 'light', opacity, 'acrylic');
    expect(calls.setOpacity).toHaveBeenLastCalledWith(opacity);
    expect(calls.setBackgroundMaterial).toHaveBeenLastCalledWith('acrylic');
    expect(calls.setBackgroundColor).toHaveBeenLastCalledWith('#00000000');
  }
  applyWindowAppearance(window, 'light', 0.58, 'normal');
  expect(calls.setOpacity).toHaveBeenLastCalledWith(0.58);
  expect(calls.setBackgroundColor).toHaveBeenLastCalledWith('#f7fbff');
  expect(calls.setBackgroundMaterial).toHaveBeenLastCalledWith('none');
  expect(calls.setBackgroundColor.mock.invocationCallOrder.at(-1)).toBeGreaterThan(
    calls.setBackgroundMaterial.mock.invocationCallOrder.at(-1)!
  );
  calls.setBackgroundMaterial.mockImplementation(() => {
    throw new Error('System material unavailable');
  });
  expect(() => applyWindowAppearance(window, 'dark', 0.7, 'liquid-glass')).not.toThrow();
  expect(calls.setOpacity).toHaveBeenLastCalledWith(1);
  expect(calls.setBackgroundColor).toHaveBeenLastCalledWith('#00000000');
  applyWindowAppearance(window, 'dark', 0.1, 'acrylic');
  expect(calls.setOpacity).toHaveBeenLastCalledWith(0.55);
  applyWindowAppearance(window, 'dark', 1.5, 'acrylic');
  expect(calls.setOpacity).toHaveBeenLastCalledWith(1);
});
