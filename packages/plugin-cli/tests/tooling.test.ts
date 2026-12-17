import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import {
  manifestSchema,
  checkApi,
  doctor,
  testPlugin,
  createPlugin,
  validatePlugin,
} from '../src/index';
import { compareCatalog } from '../src/commands/check_api';
import { checkCompatibility } from '../src/commands/doctor';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const base = {
  schemaVersion: '1.1',
  runtime: 'hybrid',
  permissions: [],
  hostVersionRange: '>=1.1.0',
};
it('reports unsupported versions and legacy manifests separately', () => {
  expect(checkCompatibility(base).errors).toEqual([]);
  expect(checkCompatibility({ ...base, hostVersionRange: '=1.1.0' }).errors).toEqual([
    'hostVersionRange incompatible with 1.2.0',
  ]);
  expect(checkCompatibility({ ...base, schemaVersion: '1.0' }).warnings).toHaveLength(1);
  expect(
    checkCompatibility({ ...base, pluginApiVersion: '^2.0.0', permissions: ['unknown'] }, '1.0.0')
      .errors
  ).toHaveLength(3);
  expect(checkCompatibility({ ...base, uiApiVersion: '~1.0.0' }).errors).toHaveLength(0);
  expect(compareCatalog('test', ['a', 'b'], ['a', 'c'])).toHaveLength(2);
});
it('checks SDK, host permissions, IPC, documentation and source examples together', async () => {
  const result = await checkApi(repo);
  expect(result.errors).toEqual([]);
  expect(result.channels).toBeGreaterThan(30);
  expect(result.examples).toContain('music-player');
});
it.each(['vue', 'react'] as const)(
  'generates completions and runs the %s starter test',
  async (framework) => {
    const parent = await fs.mkdtemp(path.join(process.cwd(), '.guyantools-tooling-'));
    try {
      const root = await createPlugin('demo', framework, parent);
      const manifest = await validatePlugin(root, { checkEntryFiles: false });
      const schema = JSON.parse(await fs.readFile(path.join(root, manifest.$schema), 'utf8'));
      expect(schema).toEqual(manifestSchema());
      expect(schema.properties.permissions.items.enum).toContain('storage.self');
      expect(schema.properties.contributes.properties.events.items.properties.event.enum).toContain(
        'theme.changed'
      );
      expect((await doctor(root, undefined, true)).errors).toEqual([]);
      await testPlugin(root);
      manifest.contributes.widgets = [
        { id: 'widget', title: 'Demo', render: 'custom', entry: 'dist/widgets/demo.html' },
      ];
      await fs.writeFile(path.join(root, 'guyantools.plugin.json'), JSON.stringify(manifest));
      await fs.mkdir(path.join(root, 'dist'));
      for (const name of ['index.html', 'worker.html'])
        await fs.writeFile(path.join(root, 'dist', name), 'ok');
      await expect(validatePlugin(root)).rejects.toThrow(/ENTRY_MISSING.*widgets/);
    } finally {
      await fs.rm(parent, { recursive: true, force: true });
    }
  }
);
