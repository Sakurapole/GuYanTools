import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { it, expect } from 'vitest';
import { doctor, manifestSchema } from '../src/index';
import { checkNativeManifest, nativeManifestSchema } from '../src/commands/native';

it('documents separate Worker and native desktop surfaces and the opt-in grant', () => {
  const worker = manifestSchema().properties;
  const native = nativeManifestSchema().properties;
  expect(worker.permissions.items.enum).toContain('desktop.instances.manage');
  expect(native.permissions.items.enum).toContain('desktop.instances.manage');
  for (const [schema, modes] of [
    [worker.contributes.properties.desktopWidgets, ['remote', 'declarative', 'card']],
    [native.contributes.properties.desktopWidgets, ['native', 'card']],
  ] as const) {
    expect(schema).toMatchObject({
      items: {
        properties: {
          render: { enum: modes },
          card: {
            properties: {
              actions: { maxItems: 3 },
              initial: { properties: { rows: { maxItems: 6 } } },
            },
          },
        },
      },
    });
  }
});
it.each([
  'examples/desktop-clock',
  'examples/desktop-notes',
  'examples/desktop-monitor',
  'native_apps/apps/wallpaper-engine',
])('validates the independent %s project without installing it', async (name) => {
  const dir = new URL('../../../' + name + '/', import.meta.url);
  const report = await doctor(fileURLToPath(dir), '1.2.0', true);
  expect(report.errors).toEqual([]);
  expect(report.desktopWidgets).toBe(1);
  if (name.startsWith('native_apps/')) {
    const manifest = JSON.parse(await readFile(new URL('guyantools.plugin.json', dir), 'utf8'));
    checkNativeManifest(manifest);
    manifest.contributes.desktopWidgets[0].actionId = 'other.act';
    expect(() => checkNativeManifest(manifest)).toThrow('widget command');
  }
});
