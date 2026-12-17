import { dialog } from 'electron';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import type { PluginQuickLaunchInput } from '@guyantools/plugin-sdk';
import type { QuickLaunchPick } from '@/contracts/quick_launch';
import { previousWindowTitle, withInputDialog } from './window';

export async function selectPluginInput(
  pick: QuickLaunchPick
): Promise<PluginQuickLaunchInput | undefined> {
  if (pick === 'window') {
    const title = previousWindowTitle();
    if (!title) throw new Error('没有可用的前台应用窗口');
    return { type: 'window', title };
  }
  if (!['image', 'file', 'directory'].includes(pick)) throw new Error('无效输入');
  const response = await withInputDialog((win) =>
    dialog.showOpenDialog(win, {
      properties: [pick === 'directory' ? 'openDirectory' : 'openFile'],
      filters:
        pick === 'image'
          ? [{ name: 'PNG / JPEG (≤ 1 MiB)', extensions: ['png', 'jpg', 'jpeg'] }]
          : undefined,
    })
  );
  if (response.canceled || !response.filePaths[0]) return;
  const selected = response.filePaths[0];
  const name = path.basename(selected);
  const info = await lstat(selected);
  if (pick === 'directory' && info.isDirectory()) return { type: pick, name };
  if (!info.isFile()) throw new Error('仅支持普通文件');
  if (pick === 'file') return { type: pick, name, size: info.size };
  const max = 1024 * 1024;
  if (info.size > max) throw new Error('图片超过 1 MiB');
  const file = await open(selected, 'r');
  try {
    const bytes = Buffer.alloc(max + 1);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead !== info.size) throw new Error('文件已变更');
    const mime =
      bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        ? 'image/png'
        : bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
          ? 'image/jpeg'
          : undefined;
    if (!mime) throw new Error('请选择 PNG 或 JPEG 图片');
    return {
      type: 'image',
      name,
      mime,
      dataUrl: 'data:' + mime + ';base64,' + bytes.toString('base64', 0, bytesRead),
    };
  } finally {
    await file.close();
  }
}
