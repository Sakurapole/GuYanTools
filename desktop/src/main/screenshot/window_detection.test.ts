import { describe, expect, it } from 'vitest';
import { mapNativeWindowsToCaptureSources } from './window_detection';

describe('native window detection', () => {
  it('matches capture source ids and converts physical bounds to display DIP coordinates', () => {
    const windows = mapNativeWindowsToCaptureSources(
      [{ id: 'hwnd:0x123', title: 'Editor', processName: 'editor.exe', physicalBounds: { x: -1800, y: 120, width: 900, height: 600 } }],
      [{ id: 'window:88', name: 'Editor', display_id: '2' }],
      [{ id: 2, scaleFactor: 1.5, bounds: { x: -1920, y: 0, width: 1280, height: 720 }, workArea: { x: -1920, y: 0, width: 1280, height: 680 } }]
    );
    expect(windows).toEqual([{ id: 'window:88', title: 'Editor', processName: 'editor.exe', displayId: 2, boundsExact: true, bounds: { x: -1200, y: 80, width: 600, height: 400 } }]);
  });

  it('does not invent bounds when the native HWND cannot be matched', () => {
    expect(mapNativeWindowsToCaptureSources(
      [{ id: 'hwnd:0x123', title: 'Editor', physicalBounds: { x: 0, y: 0, width: 400, height: 300 } }],
      [{ id: 'window:88', name: 'Other', display_id: '1' }],
      [{ id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }]
    )).toEqual([]);
  });

  it('does not reuse one HWND for duplicate window titles', () => {
    const windows = mapNativeWindowsToCaptureSources(
      [{ id: 'hwnd:0x1', title: 'Editor', physicalBounds: { x: 20, y: 20, width: 300, height: 200 } }],
      [
        { id: 'window:1', name: 'Editor', display_id: '1' },
        { id: 'window:2', name: 'Editor', display_id: '1' },
      ],
      [{ id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 0, width: 1280, height: 680 } }]
    );
    expect(windows).toHaveLength(1);
    expect(windows[0].id).toBe('window:1');
  });
});
