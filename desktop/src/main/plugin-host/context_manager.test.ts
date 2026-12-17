import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginCommandContext, PluginMenuContribution } from '@guyantools/plugin-sdk';
import { fileMenuSelection } from '@/windows/main/composables/useContextMenu';
import { PluginContextManager, recheckMenuContext, type MenuExecution } from './context_manager';
import { FileGrantService } from './services/file_grant_service';

vi.mock('@/windows/main/composables/useInAppNotification', () => ({ notifyError: vi.fn() }));
const menu: PluginMenuContribution = {
  id: 'run',
  commandId: 'demo.run',
  title: 'Run',
  target: 'context',
};
const context: PluginCommandContext = { source: 'context', workspaceKey: 'home' };
const recheck = async () => ({
  workspaceKey: 'home',
  permissions: ['files.read', 'workspace.read'],
});
const run = vi.fn(async (input: PluginCommandContext) => input);
const files = new FileGrantService();
const manager = new PluginContextManager(files);

describe('host menu context', () => {
  afterEach(() => {
    run.mockClear();
    manager.clearPlugin('demo');
  });
  it('rejects stale workspace, target, owner, conditions, malformed inputs and paths', () => {
    for (const patch of [
      { source: 'app' },
      { workspaceKey: 'old' },
      { path: 'C:/file' },
      { selection: { count: -1 } },
      { selection: { count: 1, text: 'hidden' } },
      { widget: { pluginId: 'other', widgetId: 'music', instanceId: '1' } },
      {
        resource: { origin: 'knowledge', kind: 'markdown', id: '../file' },
        selection: { count: 1 },
      },
      {
        resource: { origin: 'local', kind: 'file', file: { grantId: 'other', name: 'input' } },
        selection: { count: 1 },
      },
    ]) {
      expect(() =>
        recheckMenuContext('demo', menu, { ...context, ...patch } as PluginCommandContext, 'home')
      ).toThrow(/CONTEXT_INVALID/);
    }
    expect(() =>
      recheckMenuContext('demo', { ...menu, when: 'resource.kind == "image"' }, context, 'home')
    ).toThrow();
    const card = { ...context, widget: { pluginId: 'demo', widgetId: 'music', instanceId: 'two' } };
    expect(
      recheckMenuContext('demo', { ...menu, when: 'widget.widgetId == "music"' }, card, 'home')
    ).toEqual(card);
  });
  it('matches workspace locally and withholds its key without workspace.read', async () => {
    const request: MenuExecution = {
      pluginId: 'demo',
      menu: { ...menu, when: 'workspaceKey == "home"' },
      context,
      recheck: async () => ({ workspaceKey: 'home', permissions: [] }),
    };
    expect(await manager.execute(request, run)).toEqual({ source: 'context' });
    expect(await manager.execute({ ...request, recheck }, run)).toEqual(context);
  });
  it('requires consent and a fresh host check before releasing selected text', async () => {
    const request: MenuExecution = {
      pluginId: 'demo',
      menu: { ...menu, input: 'text', when: 'selection.hasText' },
      context: { ...context, selection: { count: 1, hasText: true, text: 'translate me' } },
      recheck,
    };
    await expect(manager.execute(request, run)).rejects.toThrow();
    await expect(
      manager.execute({ ...request, confirmText: async () => false }, run)
    ).rejects.toThrow();
    const fresh = vi
      .fn(recheck)
      .mockResolvedValueOnce(await recheck())
      .mockResolvedValueOnce({ workspaceKey: 'other', permissions: [] });
    await expect(
      manager.execute({ ...request, confirmText: async () => true, recheck: fresh }, run)
    ).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    await manager.execute({ ...request, confirmText: async () => true }, run);
    expect(run).toHaveBeenCalledWith(request.context);
  });
  it('invalidates pending consent on disable and refuses requests after disposal', async () => {
    const instance = new PluginContextManager(files);
    const request: MenuExecution = {
      pluginId: 'demo',
      menu: { ...menu, input: 'text' },
      context: { ...context, selection: { count: 1, hasText: true, text: 'selected' } },
      recheck,
      confirmText: async () => {
        instance.clearPlugin('demo');
        return true;
      },
    };
    await expect(instance.execute(request, run)).rejects.toThrow();
    instance.dispose();
    await expect(instance.execute({ ...request, menu, context }, run)).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });
  it('matches the renderer fingerprint, isolates one read-only file and revokes even after failure', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'context-test-'));
    try {
      const chosen = path.join(dir, 'private.JPG');
      const other = path.join(dir, 'sibling.JPG');
      await writeFile(chosen, 'photo');
      await writeFile(other, 'other');
      const info = await stat(chosen);
      const target = fileMenuSelection('local', () => [
        {
          name: 'private.JPG',
          path: chosen,
          source: 'local',
          isDir: false,
          size: info.size,
          modifiedAt: Math.trunc(info.mtimeMs),
        },
      ]);
      const request: MenuExecution = {
        pluginId: 'demo',
        menu: { ...menu, input: 'file', when: 'resource.kind == "image"' },
        context: {
          ...context,
          ...target.metadata,
          resource: { ...target.metadata.resource!, fingerprint: await target.fingerprint!() },
        },
        recheck,
        pickFile: vi.fn(async () => chosen),
      };
      await expect(
        manager.execute(
          { ...request, recheck: async () => ({ workspaceKey: 'home', permissions: [] }) },
          run
        )
      ).rejects.toThrow();
      expect(request.pickFile).not.toHaveBeenCalled();
      await expect(
        manager.execute({ ...request, pickFile: async () => null }, run)
      ).rejects.toThrow();
      await expect(
        manager.execute({ ...request, pickFile: async () => other }, run)
      ).rejects.toThrow();
      expect(run).not.toHaveBeenCalled();
      let grant = '';
      await expect(
        manager.execute(request, async (payload) => {
          expect(payload.resource).not.toHaveProperty('fingerprint');
          expect(JSON.stringify(payload)).not.toContain('private');
          const { name, grantId } = payload.resource!.file!;
          grant = grantId;
          expect((await files.read('demo', grantId, name)).toString()).toBe('photo');
          await expect(files.read('demo', grantId, 'sibling.JPG')).rejects.toThrow();
          await expect(files.read('other', grantId, name)).rejects.toThrow();
          await expect(files.write('demo', grantId, name, Buffer.from('write'))).rejects.toThrow();
          throw new Error('command failed');
        })
      ).rejects.toThrow('command failed');
      expect(() => files.getAccessMode('demo', grant)).toThrow();
      await manager.execute(request, async (payload) => {
        const id = payload.resource!.file!.grantId;
        manager.clearPlugin('demo');
        expect(() => files.getAccessMode('demo', id)).toThrow();
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
