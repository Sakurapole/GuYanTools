import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type { NativeRuntimeManifest } from '@/contracts/native_runtime';
import { NativeRuntimeManager, type NativeRuntimeHandle } from '@/main/native-runtime/manager';
import { spawnNativeRuntimeProcess } from '@/main/native-runtime/supervisor';
import { getPluginResourceRoot } from './runtime_security';
import { PluginApiError } from './plugin_api_error';
import type { PluginLogSink } from './runtime_logs';

function platformKey() {
  return process.platform === 'win32' ? `win32-${process.arch}-msvc` : `${process.platform}-${process.arch}`;
}

export interface NativeCoreServiceOptions {
  onEvent: (pluginId: string, channel: string, payload: unknown, sequence?: number) => void;
  onUnexpectedExit?: (pluginId: string) => void;
  onRequest?: (pluginId: string, channel: string, payload: unknown) => Promise<unknown>;
  logForPlugin?: (pluginId: string) => PluginLogSink;
}

export class NativeCoreService {
  private readonly active = new Set<string>();
  private readonly generations = new Map<string, number>();
  private readonly launches = new Map<string, Promise<NativeRuntimeHandle>>();
  private readonly manager: NativeRuntimeManager;

  constructor(private readonly options: NativeCoreServiceOptions) {
    this.manager = new NativeRuntimeManager({
      createProcess: async (context) => {
        if (!context.rootPath || !context.resolvedEntryPath)
          throw new Error('NATIVE_CORE_ENTRY_UNAVAILABLE');
        return spawnNativeRuntimeProcess({
          ...context,
          rootPath: context.rootPath,
          resolvedEntryPath: context.resolvedEntryPath,
          log: options.logForPlugin?.(context.pluginId),
        });
      },
      onEvent: (pluginId, message) => {
        if (message.channel) {
          this.options.onEvent(pluginId, message.channel, message.payload, message.sequence);
        }
      },
      onUnexpectedExit: (pluginId) => {
        this.options.onUnexpectedExit?.(pluginId);
      },
      onRequest: (pluginId, message) => {
        if (!message.channel) throw new Error('NATIVE_CORE_CHANNEL_INVALID');
        return this.options.onRequest?.(pluginId, message.channel, message.payload);
      },
    });
  }

  async invoke(record: InstalledPluginRecord, method: string, payload?: unknown) {
    const declaration = record.manifest.nativeCore;
    if (
      !declaration ||
      record.manifest.runtime !== 'worker' ||
      record.manifest.workerRuntime !== 'pooled' ||
      !record.manifest.permissions.includes('native.execute') ||
      !record.approvedPermissions.includes('native.execute')
    ) {
      throw new PluginApiError('PERMISSION_DENIED', 'NATIVE_CORE_PERMISSION_DENIED');
    }
    if (!declaration.methods.includes(method)) {
      throw new PluginApiError('PERMISSION_DENIED', 'NATIVE_CORE_METHOD_DENIED');
    }
    const handle = await this.ensure(record);
    return handle.invoke(`native-core:${method}`, payload, 30 * 60 * 1000);
  }

  async stopPlugin(pluginId: string) {
    this.active.delete(pluginId);
    this.launches.delete(pluginId);
    await this.manager.stop(pluginId, 'plugin-cleanup');
  }

  async stopAll() {
    this.active.clear();
    this.launches.clear();
    await this.manager.stopAll('app-quit');
  }

  private async ensure(record: InstalledPluginRecord) {
    const pluginId = record.manifest.id;
    this.active.add(pluginId);
    const existing = this.manager.get(pluginId);
    if (existing) return existing;
    const pending = this.launches.get(pluginId);
    if (pending) return pending;
    const launch = this.start(record);
    this.launches.set(pluginId, launch);
    try {
      return await launch;
    } finally {
      if (this.launches.get(pluginId) === launch) this.launches.delete(pluginId);
    }
  }

  private async start(record: InstalledPluginRecord) {
    const declaration = record.manifest.nativeCore!;
    const key = platformKey();
    const artifactKey = declaration.artifacts[key] ? key : process.platform;
    const artifact = declaration.artifacts[artifactKey];
    const entry =
      record.resolvedEntryPaths.nativeCore?.[artifactKey] ??
      Object.values(record.resolvedEntryPaths.nativeCore ?? {})[0];
    if (!artifact || !entry) throw new PluginApiError('TOOL_UNAVAILABLE', 'NATIVE_CORE_ARTIFACT_UNAVAILABLE');
    const bytes = await fs.readFile(entry);
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    if (digest.toLowerCase() !== artifact.sha256.toLowerCase())
      throw new PluginApiError('PERMISSION_DENIED', 'NATIVE_CORE_HASH_MISMATCH');
    const rootPath = getPluginResourceRoot(record, 'worker');
    const generation = (this.generations.get(record.manifest.id) ?? 0) + 1;
    this.generations.set(record.manifest.id, generation);
    const manifest: NativeRuntimeManifest = {
      backend: 'slint',
      protocolVersion: declaration.protocolVersion,
      tokensVersion: '1.0.0',
      entry: { [process.platform]: path.relative(rootPath, entry) },
      windows: [],
    };
    return this.manager.start(record.manifest.id, manifest, generation, rootPath, entry);
  }
}
