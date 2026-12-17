import { beforeEach, describe, expect, it, vi } from 'vitest';
import { selectPluginInput } from './plugin_input';
const { pick, title, lstat, open } = vi.hoisted(() => ({
  pick: vi.fn(),
  title: vi.fn(),
  lstat: vi.fn(),
  open: vi.fn(),
}));
vi.mock('electron', () => ({ dialog: { showOpenDialog: pick } }));
vi.mock('./window', () => ({
  previousWindowTitle: title,
  withInputDialog: (fn: (win: object) => unknown) => fn({}),
}));
vi.mock('node:fs/promises', () => ({ lstat, open }));
beforeEach(() => {
  vi.resetAllMocks();
  pick.mockResolvedValue({ filePaths: ['/private/user/file.png'] });
  lstat.mockResolvedValue({ size: 8, isFile: () => true });
});
describe('explicit plugin input', () => {
  it('returns only the selected name and metadata for files and directories', async () => {
    expect(await selectPluginInput('file')).toEqual({ type: 'file', name: 'file.png', size: 8 });
    lstat.mockResolvedValueOnce({ isDirectory: () => true });
    expect(await selectPluginInput('directory')).toEqual({ type: 'directory', name: 'file.png' });
    expect(open).not.toHaveBeenCalled();
  });
  it('limits image reads and closes the handle', async () => {
    lstat.mockResolvedValueOnce({ isFile: () => true, size: 1048577 });
    await expect(selectPluginInput('image')).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
    const close = vi.fn();
    open.mockResolvedValue({
      read: (target: Buffer) => ({
        bytesRead: Buffer.from('89504e470d0a1a0a', 'hex').copy(target),
      }),
      close,
    });
    expect(await selectPluginInput('image')).toEqual({
      type: 'image',
      name: 'file.png',
      mime: 'image/png',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    expect(close).toHaveBeenCalledOnce();
  });
  it('does not read on cancellation and obtains window titles only from the host', async () => {
    pick.mockResolvedValueOnce({ canceled: true });
    expect(await selectPluginInput('file')).toBeUndefined();
    expect(lstat).not.toHaveBeenCalled();
    await expect(selectPluginInput('window')).rejects.toThrow();
    title.mockReturnValue('GuYanTools');
    expect(await selectPluginInput('window')).toEqual({ type: 'window', title: 'GuYanTools' });
  });
});
