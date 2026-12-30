import { describe, expect, it } from 'vitest';
import { BrowserDirectoryService } from './directory';
import type { InstalledPluginRecord } from '../../contracts/plugin_host';

const record = (approvedPermissions: string[], enabled = true): InstalledPluginRecord => ({
  manifest: {
    schemaVersion: '1.1',
    id: 'example.browser-notes',
    name: 'notes',
    displayName: 'Notes',
    version: '1.0.0',
    description: '',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.0.0',
    trustLevel: 'sandboxed',
    runtime: 'worker',
    entry: { worker: 'worker.js' },
    permissions: ['commands.execute', 'browser.selection.read', 'storage.self'],
    capabilities: [],
    contributes: {
      commands: [
        {
          id: 'example.browser-notes.saveSelection',
          title: 'Save selection',
          visibility: 'browser',
        },
      ],
      browser: [
        {
          id: 'save-selection',
          trigger: 'contextMenu.selection',
          mode: 'action',
          commandId: 'example.browser-notes.saveSelection',
          fields: ['selectionText'],
        },
      ],
    },
  },
  enabled,
  status: enabled ? 'enabled' : 'disabled',
  installSource: { type: 'local', value: '.' },
  resolvedEntryPaths: { worker: 'worker.js' },
  approvedPermissions: approvedPermissions as any,
  installedAt: '',
  updatedAt: '',
});

describe('BrowserDirectoryService', () => {
  it('lists only enabled plugins with command grants', () => {
    const service = new BrowserDirectoryService();
    expect(
      service.getDirectory([record(['commands.execute']), record(['commands.execute'], false)])
        .actions
    ).toHaveLength(0);
    expect(
      service.getDirectory([record(['commands.execute', 'browser.selection.read'])]).actions[0]
    ).toMatchObject({ bindingId: 'example.browser-notes:save-selection' });
  });
});
