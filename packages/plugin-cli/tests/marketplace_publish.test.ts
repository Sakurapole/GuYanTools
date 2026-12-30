import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { publish } from '../src/commands/publish';
import type { CommandSpec, PublishConfig } from '../src/publish/publish_config';

const tempFolders: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const dir of tempFolders.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gt-market-publish-'));
  tempFolders.push(root);
  const plugin = path.join(root, 'demo');
  const catalogWorkspace = path.join(root, 'market');
  await fs.mkdir(path.join(plugin, 'src'), { recursive: true });
  await fs.mkdir(catalogWorkspace);
  const manifest = {
    schemaVersion: '1.1',
    id: 'demo.worker',
    name: 'demo',
    displayName: 'Demo',
    version: '1.0.0',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    trustLevel: 'sandboxed',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.2.0',
    entry: { worker: 'dist/worker.js' },
    permissions: [],
    capabilities: [],
  };
  await fs.writeFile(path.join(plugin, 'guyantools.plugin.json'), JSON.stringify(manifest));
  await fs.writeFile(path.join(plugin, 'src/worker.ts'), 'export async function activate() {}');
  const config: PublishConfig = {
    repository: 'https://github.com/example/demo',
    marketplace: 'fixture',
    rootPath: plugin,
    catalogMode: 'pull-request',
    releaseAsset: true,
  };
  const key = generateKeyPairSync('ed25519');
  const pem = key.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const body = { schemaVersion: '1.0', marketplaceId: 'fixture', name: 'Test', plugins: [] };
  const catalog = {
    ...body,
    signature: {
      publicKey: key.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      algorithm: 'ed25519',
      signedAt: new Date().toISOString(),
      signature: sign(null, Buffer.from(JSON.stringify(body)), key.privateKey).toString('base64'),
    },
  };
  const file = path.join(catalogWorkspace, 'catalog.json');
  await fs.writeFile(file, JSON.stringify(catalog));
  const commands: CommandSpec[] = [];
  const executor = {
    async run(spec: CommandSpec) {
      commands.push(spec);
      const stdout =
        spec.command === 'git' && spec.args[0] === 'rev-parse' ? 'e'.repeat(40) : 'true';
      return { stdout, stderr: '' };
    },
  };
  const pack = async () => ({
    archive: path.join(plugin, 'demo.zip'),
    sha256: 'a'.repeat(64),
    manifestSha256: 'b'.repeat(64),
    signature: {
      ...catalog.signature,
      algorithm: 'ed25519' as const,
      signature: sign(
        null,
        Buffer.from('demo.worker\n1.0.0\n' + 'a'.repeat(64)),
        key.privateKey
      ).toString('base64'),
    },
  });
  return { plugin, file, catalog, config, pem, commands, pack, catalogWorkspace, executor };
}

it('uses a production-only tag for Workers and does not change the source index', async () => {
  const { plugin, config } = await fixture();
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: plugin, windowsHide: true, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'tag.gpgSign', 'false');
  git('add', 'src/worker.ts');
  const original = git('ls-files', '--stage');
  const result = await publish({ config, noPush: true });
  expect(git('ls-files', '--stage')).toBe(original);
  const files = git('ls-tree', '-r', '--name-only', result.tag).split('\n');
  expect(files).toContain('dist/worker.js');
  expect(files).not.toContain('src/worker.ts');
  expect(result.catalogEntry).toMatchObject({
    runtime: 'worker',
    trustLevel: 'sandboxed',
    manifestPath: 'guyantools.plugin.json',
    packageUrl: config.repository + '/releases/download/v1.0.0/demo.zip',
    packageSha256: result.sha256,
    resolvedCommit: git('rev-parse', result.tag + '^{}'),
  });
  expect(result.catalogEntry.manifestSha256).toMatch(/^[a-f0-9]{64}$/);
}, 30000);

it('submits only the candidate when a pull request targets a signed marketplace', async () => {
  const f = await fixture();
  await publish(f);
  const file = path.join(f.catalogWorkspace, 'submissions/demo.worker-1.0.0.json');
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({
    id: 'demo.worker',
    packageSha256: 'a'.repeat(64),
  });
  expect(JSON.parse(await fs.readFile(f.file, 'utf8'))).toEqual(f.catalog);
  expect(f.commands.find((c) => c.args[0] === 'add')?.args).toEqual([
    'add',
    'submissions/demo.worker-1.0.0.json',
  ]);
});

it('checks the signer before pushing and signs the updated index with the same key', async () => {
  const f = await fixture();
  f.config.catalogMode = 'direct';
  f.config.allowDirectPublish = true;
  vi.stubEnv('GUYANTOOLS_CATALOG_SIGNING_KEY', undefined);
  await expect(publish(f)).rejects.toThrow('REQUIRES_SIGNER');
  expect(f.commands.some((c) => ['push', 'tag', 'release'].includes(c.args[0]))).toBe(false);
  vi.stubEnv('GUYANTOOLS_CATALOG_SIGNING_KEY', f.pem);
  await publish(f);
  const { signature, ...body } = JSON.parse(await fs.readFile(f.file, 'utf8'));
  expect(
    verify(
      null,
      Buffer.from(JSON.stringify(body)),
      f.catalog.signature.publicKey,
      Buffer.from(signature.signature, 'base64')
    )
  ).toBe(true);
  expect(
    JSON.parse(await fs.readFile(path.join(f.catalogWorkspace, 'plugins/demo.worker.json'), 'utf8'))
  ).toEqual(body.plugins[0]);
});
