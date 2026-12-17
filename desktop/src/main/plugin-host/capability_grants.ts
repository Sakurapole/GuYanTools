import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { PluginCapabilityFileInput, PluginCapabilitySchema } from '@guyantools/plugin-sdk';
import type { FileGrantService } from './services/file_grant_service';
import { PluginApiError } from './plugin_api_error';

export type CapabilityFiles = Pick<FileGrantService, 'read' | 'resolve'>;
const maxFileBytes = 64 * 1024 * 1024;
const denied = () => new PluginApiError('FILE_NOT_GRANTED', 'PLUGIN_CAPABILITY_GRANT_DENIED');
interface PendingFile {
  owner: string;
  bytes: Uint8Array;
  check: () => void;
}
/** The underlying service validates source ownership, access mode, expiry and byte quota. */
export class CapabilityGrants {
  private readonly handles = new Map<string, PendingFile>();
  private reserved = 0;
  read(owner: string, handle: string, offset: number, length: number): Uint8Array {
    const file = this.handles.get(handle);
    if (!file || file.owner !== owner) throw denied();
    file.check();
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > file.bytes.length ||
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      length > 1024 * 1024
    )
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_CAPABILITY_RANGE_INVALID');
    return Uint8Array.from(file.bytes.subarray(offset, offset + length));
  }
  async handoff(
    schema: PluginCapabilitySchema,
    value: unknown,
    source: string,
    owner: string,
    files: CapabilityFiles | undefined,
    authorize: () => void,
    cleanup: Array<() => void>
  ): Promise<unknown> {
    if (schema.type === 'file') {
      if (!files) throw denied();
      authorize();
      const { grantId, targetPath } = value as PluginCapabilityFileInput;
      let size = 0;
      try {
        const root = await realpath(files.resolve(source, grantId, '.', 'read'));
        const resolved = await realpath(files.resolve(source, grantId, targetPath, 'read'));
        const relative = path.relative(root, resolved);
        if (
          !relative ||
          relative === '..' ||
          relative.startsWith('..' + path.sep) ||
          path.isAbsolute(relative)
        )
          throw denied();
        const info = await stat(resolved);
        if (
          !info.isFile() ||
          info.size > maxFileBytes ||
          this.reserved + info.size > maxFileBytes * 2
        )
          throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_CAPABILITY_GRANT_QUOTA');
        authorize();
        size = info.size;
        this.reserved += size;
        const bytes = await files.read(source, grantId, relative);
        if (bytes.byteLength !== size) throw denied();
        const check = () => {
          authorize();
          try {
            files.resolve(source, grantId, relative, 'read');
          } catch {
            throw denied();
          }
        };
        check();
        const handle = randomUUID();
        this.handles.set(handle, { owner, bytes, check });
        cleanup.push(() => {
          this.handles.delete(handle);
          this.reserved -= size;
        });
        return { handle, size };
      } catch (error) {
        this.reserved -= size;
        if (error instanceof PluginApiError) throw error;
        throw denied();
      }
    }
    if (schema.type === 'object' && schema.properties) {
      const data = value as Record<string, unknown>;
      for (const [key, child] of Object.entries(schema.properties)) {
        if (Object.hasOwn(data, key))
          data[key] = await this.handoff(
            child,
            data[key],
            source,
            owner,
            files,
            authorize,
            cleanup
          );
      }
    } else if (schema.type === 'array' && schema.items) {
      const array = value as unknown[];
      for (let i = 0; i < array.length; i++)
        array[i] = await this.handoff(
          schema.items,
          array[i],
          source,
          owner,
          files,
          authorize,
          cleanup
        );
    }
    return value;
  }
}
