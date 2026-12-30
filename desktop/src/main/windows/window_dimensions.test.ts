import { expect, it } from 'vitest';
import { fitWindowToWorkArea } from './window_dimensions';

it('fits the main window when the available screen is reduced or changes origin', () => {
  const work = { x: -1240, y: -780, width: 1200, height: 740 };
  expect(fitWindowToWorkArea({ x: 45, y: 12, width: 1366, height: 768 }, work)).toEqual(work);
  const existing = { x: -1200, y: -644, width: 680, height: 470 };
  expect(fitWindowToWorkArea(existing, work)).toEqual(existing);
  expect(fitWindowToWorkArea({ ...existing, x: -50, y: -90 }, work)).toEqual({
    ...existing,
    x: -720,
    y: -510,
  });
  expect(fitWindowToWorkArea(existing, { x: 0, y: 42, width: 980, height: 720 })).toEqual({
    ...existing,
    x: 0,
    y: 42,
  });
});
