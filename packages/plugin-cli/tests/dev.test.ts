import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPlugin } from '../src/commands/create';
import { doctor } from '../src/commands/doctor';
import { devPlugin } from '../src/commands/dev';

describe('plugin dev', () => {
  it('serves the built worker and source map without an HTML session or extra chunks', async () => {
    const parent = await fs.mkdtemp(path.join(process.cwd(), '.guyantools-pooled-dev-'));
    let dev: Awaited<ReturnType<typeof devPlugin>> | undefined;
    try {
      const root = await createPlugin('dev-counter', 'vue', parent, { remoteWidget: true });
      dev = await devPlugin({ rootPath: root, port: 0 });
      expect(dev.session.uiUrl).toMatch(/guyantools[.]plugin[.]json$/);
      expect(dev.session.workerUrl).toMatch(/worker[.]js$/);
      const code = await (await fetch(dev.session.workerUrl)).text();
      expect(code).toContain('activate');
      expect(code).toBe(await fs.readFile(path.join(root, 'dist/worker.js'), 'utf8'));
      const map = JSON.parse(await fs.readFile(path.join(root, 'dist/worker.js.map'), 'utf8'));
      expect(map.sources).toContain('../src/worker.ts');
      await fs.writeFile(
        path.join(root, 'src/worker.ts'),
        'export function activate(api) { api.media.createPlayer({}); }'
      );
      expect((await doctor(root, undefined, true)).errors.join(' ')).toContain('media.playback');
      await fs.writeFile(
        path.join(root, 'src/worker.ts'),
        'export function activate() { document.title = 1; }'
      );
      expect((await doctor(root, undefined, true)).errors.join(' ')).toContain('document');
    } finally {
      await dev?.stop();
      await fs.rm(parent, { recursive: true, force: true });
    }
  }, 15000);

  it('rebuilds the worker and reattaches the session after a source change', async () => {
    const parent = await fs.mkdtemp(path.join(process.cwd(), '.guyantools-watch-'));
    let result: Awaited<ReturnType<typeof devPlugin>> | undefined;
    try {
      const root = await createPlugin('watch-demo', 'vue', parent, { remoteWidget: true });
      const attached: string[] = [];
      result = await devPlugin({
        rootPath: root,
        port: 0,
        attach: async (session) => {
          attached.push(session.startedAt);
        },
      });
      const before = await (await fetch(result.devSession.workerUrl)).text();
      await fs.appendFile(
        path.join(root, 'src/worker.ts'),
        '\nexport const __livePluginUpdate = \"live plugin update\";\n'
      );
      for (let attempt = 0; attempt < 50; attempt++) {
        const after = await (
          await fetch(result.devSession.workerUrl + '?reload=' + attempt)
        ).text();
        if (after.includes('live plugin update') && attached.length > 1) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const after = await (await fetch(result.devSession.workerUrl)).text();
      expect(after).not.toBe(before);
      expect(attached.length).toBeGreaterThan(1);
    } finally {
      await result?.stop();
      await fs.rm(parent, { recursive: true, force: true });
    }
  }, 15000);

  it.each(['vue', 'react'] as const)(
    'serves a real loopback %s worker and cleans up the session',
    async (framework) => {
      const parent = await fs.mkdtemp(path.join(process.cwd(), '.guyantools-dev-'));
      let result: Awaited<ReturnType<typeof devPlugin>> | undefined;
      try {
        const root = await createPlugin('demo', framework, parent);
        const attached: unknown[] = [];
        result = await devPlugin({
          rootPath: root,
          port: 0,
          attach: async (session) => {
            attached.push(session);
          },
        });
        const session = JSON.parse(await fs.readFile(result.sessionPath, 'utf8'));
        expect(attached).toEqual([result.devSession]);
        expect(session.uiUrl).toBe(
          'http://127.0.0.1:' + result.devSession.port + '/guyantools.plugin.json'
        );
        expect((await (await fetch(session.uiUrl)).json()).entry).toEqual({
          worker: 'dist/worker.js',
        });
        expect(await (await fetch(session.workerUrl)).text()).toBe(
          await fs.readFile(path.join(root, 'dist/worker.js'), 'utf8')
        );
        await result.stop();
        await expect(fs.access(result.sessionPath)).rejects.toThrow();
        result = undefined;
      } finally {
        await result?.stop();
        await fs.rm(parent, { recursive: true, force: true });
      }
    },
    15000
  );
});
