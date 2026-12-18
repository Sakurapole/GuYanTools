import { createRequire } from 'node:module';
import { doctor } from '../src/commands/doctor';
import { testPlugin } from '../src/commands/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPlugin } from '../src/commands/create';
import { buildPlugin } from '../src/commands/build';
import { validatePlugin } from '../src/commands/validate';
import { packPlugin } from '../src/commands/pack';
import { execFileSync } from 'node:child_process';

describe('plugin create', () => {
  it.each(['vue', 'react'] as const)(
    'declares the developer tools needed by a fresh %s project',
    async (framework) => {
      const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-cli-'));
      const root = await createPlugin('demo', framework, cwd);
      const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
      expect(pkg.devDependencies['@guyantools/plugin-cli']).toBe('^1.0.0');
      expect(pkg.devDependencies['@guyantools/plugin-sdk']).toBe('^1.0.0');
      expect(pkg.dependencies).not.toHaveProperty('@guyantools/plugin-ui');
    }
  );

  it.each(['vue', 'react'] as const)(
    'uses local tools in workspace examples for %s',
    async (framework) => {
      const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-cli-'));
      try {
        await fs.writeFile(
          path.join(repo, 'pnpm-workspace.yaml'),
          'packages: [examples/*, packages/*]'
        );
        for (const name of ['plugin-cli', 'plugin-sdk']) {
          const dir = path.join(repo, 'packages', name);
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(
            path.join(dir, 'package.json'),
            JSON.stringify({ name: `@guyantools/${name}` })
          );
        }
        const root = await createPlugin('demo', framework, path.join(repo, 'examples'));
        const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
        expect(pkg.devDependencies).toMatchObject({
          '@guyantools/plugin-cli': 'workspace:*',
          '@guyantools/plugin-sdk': 'workspace:*',
        });
        expect(pkg.scripts.typecheck).toContain('tsc --noEmit');
        expect(await fs.readdir(root, { recursive: true })).not.toContain('index.html');
        await fs.access(path.join(root, 'tsconfig.json'));
      } finally {
        await fs.rm(repo, { recursive: true, force: true });
      }
    }
  );

  it.each(['vue', 'react'] as const)(
    'creates, builds, validates, and packs the %s template',
    async (framework) => {
      const parent = await fs.mkdtemp(path.join(process.cwd(), '.guyantools-cli-test-'));
      try {
        const root = await createPlugin(`${framework}-release`, framework, parent);
        const typecheck = createRequire(import.meta.url).resolve(
          framework === 'vue' ? 'vue-tsc/bin/vue-tsc.js' : 'typescript/bin/tsc'
        );
        execFileSync(process.execPath, [typecheck, '--noEmit'], { cwd: root, stdio: 'inherit' });
        expect((await doctor(root, undefined, true)).errors).toEqual([]);
        await testPlugin(root);
        await buildPlugin(root);
        const manifest = await validatePlugin(root);
        expect(manifest).toMatchObject({
          runtime: 'worker',
          workerRuntime: 'pooled',
          executionApiVersion: 1,
        });
        expect(manifest.entry).toEqual({ worker: 'dist/worker.js' });
        expect((await doctor(root)).errors).toEqual([]);
        expect(
          (await fs.readdir(root, { recursive: true })).filter((file) => /\.html?$/i.test(file))
        ).toEqual([]);
        const packed = await packPlugin(root);
        const extracted = path.join(parent, 'extracted');
        await fs.mkdir(extracted);
        execFileSync('tar', ['-xf', packed.archive, '-C', extracted]);
        expect(await validatePlugin(extracted)).toEqual(manifest);
        expect((await doctor(extracted)).errors).toEqual([]);
        expect((await fs.readdir(path.join(extracted, 'dist'))).sort()).toEqual([
          'guyantools.plugin.json',
          'worker.bundle.json',
          'worker.js',
        ]);
        // A self-contained worker must mount a real page without a DOM or Node globals.
        execFileSync(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `
        import { readFileSync } from 'node:fs';
        import assert from 'node:assert/strict';
        import { applyRemoteFrame } from '@guyantools/plugin-sdk';
        const source = readFileSync('dist/worker.js').toString('base64');
        globalThis.process = undefined;
        const { activate } = await import('data:text/javascript;base64,' + source);
        let ready = 0, listener;
        const frames = [];
        const controller = new AbortController();
        const subscribe = () => () => {};
        await activate({
          remoteUI: { onMessage(fn) { listener = fn; return () => { listener = null; }; }, send: async frame => { frames.push(frame); } },
          ui: { onThemeChanged: subscribe }, i18n: { onLocaleChanged: subscribe },
          lifecycle: { ready: async () => ready++ },
        }, {}, controller.signal);
        assert.equal(ready,1);
        listener({type:'mount',version:1,sessionId:'demo',widgetId:'page:main',instanceId:'main',width:800,height:600,colSpan:1,rowSpan:1,visible:true,interactive:true,theme:'light',locale:'en'});
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(frames[0]?.type,'snapshot',JSON.stringify(frames));
        assert.match(JSON.stringify(applyRemoteFrame(undefined, frames[0]).root), /plugin is ready/);
        controller.abort();
        assert.equal(listener,null);
      `,
          ],
          { cwd: extracted, stdio: 'inherit' }
        );
      } finally {
        await fs.rm(parent, { recursive: true, force: true });
      }
    },
    20000
  );
});
