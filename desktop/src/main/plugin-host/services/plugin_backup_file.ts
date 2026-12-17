import { dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { open, rename, unlink, lstat } from 'node:fs/promises';
import path from 'node:path';
import { PluginApiError } from '../plugin_api_error';

export const MAX_BACKUP_BYTES = 12 * 1024 * 1024;
const filters = [{ name: 'GuYanTools 插件备份', extensions: ['json'] }];

export async function readBackupFile(file: string) {
  if (!/\.json$/i.test(file) || !(await lstat(file)).isFile())
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_BACKUP_FILE_INVALID');
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || stat.size > MAX_BACKUP_BYTES)
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_BACKUP_SIZE_INVALID');
    // Read up to the observed size plus one byte so a growing file cannot exhaust memory.
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size)
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_BACKUP_FILE_CHANGED');
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset));
  } finally {
    await handle.close();
  }
}

export async function writeBackupFile(file: string, text: string) {
  if (!/\.json$/i.test(file) || Buffer.byteLength(text) > MAX_BACKUP_BYTES)
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_BACKUP_FILE_INVALID');
  const temp = path.join(path.dirname(file), '.guyantools-' + randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } catch (err) {
    await unlink(temp).catch((): void => undefined);
    throw err;
  }
}

export const nativeBackupFiles = {
  async save(pluginId: string, text: string) {
    const result = await dialog.showSaveDialog({
      title: '导出插件备份',
      defaultPath: pluginId + '.backup.json',
      filters,
      properties: ['showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath) return false;
    try {
      await writeBackupFile(result.filePath, text);
    } catch {
      throw new PluginApiError('TOOL_FAILED', 'PLUGIN_BACKUP_WRITE_FAILED');
    }
    return true;
  },
  async pick() {
    const result = await dialog.showOpenDialog({
      title: '选择插件备份',
      properties: ['openFile'],
      filters,
    });
    if (result.canceled || result.filePaths.length !== 1) return null;
    try {
      return await readBackupFile(result.filePaths[0]);
    } catch {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_BACKUP_READ_FAILED');
    }
  },
  async confirm(pluginId: string, entries: number) {
    const result = await dialog.showMessageBox({
      type: 'warning',
      title: '导入插件备份',
      message: '将 ' + entries + ' 项数据合并到 ' + pluginId + '？',
      detail: '同名设置和数据会被覆盖，其他记录将保留。请只导入可信来源的备份。',
      buttons: ['取消', '确认导入'],
      defaultId: 0,
      cancelId: 0,
    });
    return result.response === 1;
  },
};
