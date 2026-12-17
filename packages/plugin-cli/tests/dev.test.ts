import fs from 'node:fs/promises';
import os from 'node:os';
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

  it('writes a loopback-only session file', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-dev-'));
    await fs.writeFile(
      path.join(root, 'guyantools.plugin.json'),
      JSON.stringify({ id: 'demo.plugin' })
    );
    const result = await devPlugin({
      rootPath: root,
      command: process.execPath,
      commandArgs: [
        '-e',
        'console.log("Local: http://127.0.0.1:5189/"); setInterval(() => {}, 1000)',
      ],
      port: 5189,
    });
    const session = JSON.parse(await fs.readFile(result.sessionPath, 'utf8'));
    expect(session.uiUrl).toBe('http://127.0.0.1:5189/index.html');
    expect(session.uiUrl).not.toContain('0.0.0.0');
    await result.stop();
  });

  it('uses the Vite-reported loopback port and attaches the session', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-dev-'));
    await fs.writeFile(
      path.join(root, 'guyantools.plugin.json'),
      JSON.stringify({ id: 'demo.plugin' })
    );
    const attached: unknown[] = [];
    const result = await devPlugin({
      rootPath: root,
      command: process.execPath,
      commandArgs: [
        '-e',
        'console.log("Local: http://127.0.0.1:5191/"); setInterval(() => {}, 1000)',
      ],
      attach: (session) => {
        attached.push(session);
        return Promise.resolve();
      },
    });
    expect(result.session.uiUrl).toBe('http://127.0.0.1:5191/index.html');
    expect(attached).toEqual([result.devSession]);
    await result.stop();
  });
});
