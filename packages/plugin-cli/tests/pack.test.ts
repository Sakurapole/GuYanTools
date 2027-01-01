import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { packPlugin } from '../src/commands/pack';
import { validatePlugin } from '../src/commands/validate';

async function createPackFixture(parent = os.tmpdir()) {
  const root = await fs.mkdtemp(path.join(parent, 'guyantools-pack-'));
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(
    path.join(root, 'src/worker.ts'),
    'export async function activate(api) { await api.lifecycle.ready(); }'
  );
  await fs.writeFile(
    path.join(root, 'guyantools.plugin.json'),
    JSON.stringify({
      schemaVersion: '1.1',
      id: 'demo.plugin',
      version: '1.0.0',
      name: 'demo',
      displayName: 'Demo',
      runtime: 'worker',
      workerRuntime: 'pooled',
      executionApiVersion: 1,
      hostVersionRange: '>=1.2.0',
      trustLevel: 'sandboxed',
      entry: { worker: 'dist/worker.js' },
      permissions: [],
      capabilities: [],
    })
  );
  return root;
}

describe('plugin pack', () => {
  it('packs only declared AutoHotkey scripts and rechecks bytes in the staged tree', async () => {
    const root = await createPackFixture();
    try {
      const input = path.join(root, 'guyantools.plugin.json');
      const manifest = JSON.parse(await fs.readFile(input, 'utf8'));
      const script = '#Requires AutoHotkey v2.0\nExitApp\n';
      const sha256 = crypto.createHash('sha256').update(script).digest('hex');
      manifest.permissions = ['autohotkey.execute'];
      manifest.autoHotkey = { scripts: { clock: { path: 'scripts/clock.ahk', sha256 } } };
      await fs.writeFile(input, JSON.stringify(manifest));
      await expect(packPlugin(root)).rejects.toThrow('PLUGIN_ENTRY_MISSING');
      await fs.mkdir(path.join(root, 'scripts'));
      await fs.writeFile(path.join(root, 'scripts/clock.ahk'), script);
      await fs.writeFile(path.join(root, 'scripts/private.ahk'), '; not declared');
      const { archive } = await packPlugin(root);
      const names = execFileSync('tar', ['-tf', archive], { encoding: 'utf8' });
      expect(names).toContain('scripts/clock.ahk');
      expect(names).not.toContain('private.ahk');
      const extracted = path.join(root, 'unpacked');
      await fs.mkdir(extracted);
      execFileSync('tar', ['-xf', archive, '-C', extracted]);
      expect((await validatePlugin(extracted)).autoHotkey).toEqual(manifest.autoHotkey);
      await fs.writeFile(path.join(extracted, 'scripts/clock.ahk'), '; modified');
      await expect(validatePlugin(extracted)).rejects.toThrow('PLUGIN_AUTOHOTKEY_HASH_MISMATCH');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('creates a hashable archive without development session files', async () => {
    const root = await createPackFixture();
    await fs.mkdir(path.join(root, '.guyantools'));
    await fs.writeFile(path.join(root, '.guyantools/plugin.dev.json'), 'secret');
    const result = await packPlugin(root);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect((await fs.readFile(result.archive)).subarray(0, 4)).toEqual(
      Buffer.from([0x50, 0x4b, 3, 4])
    );
    expect(execFileSync('tar', ['-tf', result.archive], { encoding: 'utf8' })).not.toMatch(
      /plugin.dev.json|[.]html|[.]map/
    );
    expect(JSON.parse(await fs.readFile(path.join(root, 'catalog-entry.json'), 'utf8')).id).toBe(
      'demo.plugin'
    );
    const extracted = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-unzip-'));
    execFileSync('tar', ['-xf', result.archive, '-C', extracted]);
    expect((await validatePlugin(extracted)).entry).toEqual({ worker: 'dist/worker.js' });
  });

  it('packs a valid production manifest and entry from a path containing an apostrophe', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), "guyantools-'quoted-"));
    const root = await createPackFixture(parent);
    const result = await packPlugin(root);
    const extracted = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-unzip-'));
    execFileSync('tar', ['-xf', result.archive, '-C', extracted]);
    expect((await validatePlugin(extracted)).entry).toEqual({ worker: 'dist/worker.js' });
    expect(await fs.readFile(path.join(extracted, 'dist/worker.js'), 'utf8')).toContain('activate');
    expect(await fs.readdir(root)).not.toContain('signature.json');
  });

  it('includes declared native cores in pooled worker packages and checks their hashes', async () => {
    const root = await createPackFixture();
    const manifestPath = path.join(root, 'guyantools.plugin.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    const relative = 'native/win32-x64-msvc/core.exe';
    const artifact = path.join(root, relative);
    const contents = Buffer.from('test native artifact');
    await fs.mkdir(path.dirname(artifact), { recursive: true });
    await fs.writeFile(artifact, contents);
    manifest.permissions.push('native.execute');
    manifest.nativeCore = {
      engine: 'native-process',
      protocolVersion: 1,
      methods: ['stats.summary'],
      artifacts: {
        'win32-x64-msvc': {
          path: relative,
          sha256: crypto.createHash('sha256').update(contents).digest('hex'),
        },
      },
    };
    await fs.writeFile(manifestPath, JSON.stringify(manifest));

    const { archive } = await packPlugin(root);
    expect(execFileSync('tar', ['-tf', archive], { encoding: 'utf8' })).toContain(relative);
    await fs.writeFile(artifact, 'changed artifact');
    await expect(validatePlugin(root)).rejects.toThrow('PLUGIN_NATIVE_CORE_HASH_MISMATCH');
  });

  it('signs the actual archive hash and publishes the same signature in the catalog', async () => {
    const root = await createPackFixture();
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    const previous = process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY;
    process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY = privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString();
    try {
      const result = await packPlugin(root);
      const zip = await fs.readFile(result.archive);
      const hash = crypto.createHash('sha256').update(zip).digest('hex');
      const signature = JSON.parse(await fs.readFile(path.join(root, 'signature.json'), 'utf8'));
      const catalog = JSON.parse(await fs.readFile(path.join(root, 'catalog-entry.json'), 'utf8'));
      expect(result.sha256).toBe(hash);
      expect(signature.packageSha256).toBe(hash);
      expect(catalog.sha256).toBe(hash);
      expect(catalog.signature.signature).toBe(signature.signature);
      expect(
        crypto.verify(
          null,
          Buffer.from(`demo.plugin\n1.0.0\n${hash}`),
          signature.publicKey,
          Buffer.from(signature.signature, 'base64')
        )
      ).toBe(true);
      const extracted = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-unzip-'));
      execFileSync('tar', ['-xf', result.archive, '-C', extracted]);
      await expect(fs.access(path.join(extracted, 'signature.json'))).rejects.toThrow();
    } finally {
      if (previous === undefined) delete process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY;
      else process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY = previous;
    }
  });

  it('does not validate a production entry until the file exists', async () => {
    const root = await createPackFixture();
    await expect(validatePlugin(root)).rejects.toThrow('PLUGIN_ENTRY_MISSING');
  });

  it('rejects a symbolic-link production entry', async () => {
    const root = await createPackFixture();
    await fs.mkdir(path.join(root, 'dist'));
    await fs.symlink(path.join(root, 'src/worker.ts'), path.join(root, 'dist/worker.js'), 'file');
    await expect(validatePlugin(root)).rejects.toThrow('PLUGIN_ENTRY_SYMLINK');
  });

  it('removes a detached signature when repacking without a signing key', async () => {
    const root = await createPackFixture();
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    const previous = process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY;
    try {
      process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY = privateKey
        .export({ type: 'pkcs8', format: 'pem' })
        .toString();
      await packPlugin(root);
      delete process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY;
      const result = await packPlugin(root);
      expect(result.signed).toBe(false);
      await expect(fs.access(path.join(root, 'signature.json'))).rejects.toThrow();
    } finally {
      if (previous === undefined) delete process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY;
      else process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY = previous;
    }
  });

  it('rejects linked files instead of copying data outside the plugin root', async () => {
    const root = await createPackFixture();
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-outside-'));
    await fs.writeFile(path.join(outside, 'secret'), 'private');
    await fs.symlink(path.join(outside, 'secret'), path.join(root, 'README.md'), 'file');
    await expect(packPlugin(root)).rejects.toThrow('PLUGIN_PACK_SYMLINK');
  });
});
