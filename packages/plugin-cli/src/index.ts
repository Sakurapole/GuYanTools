#!/usr/bin/env node
import { manifestSchema, writeManifestSchema } from './commands/schema.js';
import { doctor } from './commands/doctor.js';
import { testPlugin } from './commands/test.js';
import { checkApi } from './commands/check_api.js';
import { createPlugin } from './commands/create.js';
import { devPlugin } from './commands/dev.js';
import { validatePlugin } from './commands/validate.js';
import { buildPlugin } from './commands/build.js';
import { packPlugin } from './commands/pack.js';
import { publish, readPublishConfig } from './commands/publish.js';
import path from 'node:path';
import fs from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  createNativePlugin,
  nativeManifestSchema,
  validateNativePlugin,
  type NativeBackend,
} from './commands/native.js';
import {
  buildNativePlugin,
  buildAllNativePlugins,
  testNativePlugin,
  runNativePlugin,
} from './commands/native_cargo.js';
import { devNativePlugin } from './commands/native_dev.js';
import { packNativePlugin } from './commands/pack.js';

export { manifestSchema, writeManifestSchema, doctor, testPlugin, checkApi };
export { createPlugin } from './commands/create.js';
export { devPlugin } from './commands/dev.js';
export { validatePlugin } from './commands/validate.js';
export { buildPlugin } from './commands/build.js';
export { packPlugin } from './commands/pack.js';
export { publish } from './commands/publish.js';
export {
  buildNativePlugin,
  createNativePlugin,
  devNativePlugin,
  packNativePlugin,
  testNativePlugin,
  validateNativePlugin,
  nativeManifestSchema,
  buildAllNativePlugins,
};

function channelFromEnv() {
  const address = process.env.GUYANTOOLS_PLUGIN_DEV_CHANNEL_ADDRESS;
  const token = process.env.GUYANTOOLS_PLUGIN_DEV_CHANNEL_TOKEN;
  return address && token ? { address, token } : undefined;
}

const nativeUsage = [
  'guyantools-plugin native create <name> [--backend slint|gpui|wgpu] [--id publisher.name] [--sdk-root <crates>] [--root <parent>]',
  'guyantools-plugin native build-all [--root <apps-directory>] [--release]',
  'guyantools-plugin native <dev|preview|test|validate|doctor|build|package|pack|publish|schema> [--root <project>]',
  'build --release   doctor --source [--host-version <version>]   publish --dry-run | --no-push',
].join('\n');

async function nativeCommand(args: string[]) {
  if (!args.length || args.includes('--help')) {
    console.log(nativeUsage);
    return;
  }
  const [action, ...rest] = args;
  const flags: Record<string, string[]> = {
    create: ['backend', 'id', 'sdk-root'],
    dev: [],
    preview: [],
    test: [],
    build: ['release'],
    'build-all': ['release'],
    validate: ['source'],
    doctor: ['source', 'host-version'],
    schema: ['stdout'],
    package: [],
    pack: [],
    publish: ['dry-run', 'no-push'],
  };
  if (!Object.hasOwn(flags, action)) throw new Error(nativeUsage);
  const { positionals, values } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      backend: { type: 'string' },
      id: { type: 'string' },
      'sdk-root': { type: 'string' },
      release: { type: 'boolean' },
      source: { type: 'boolean' },
      'host-version': { type: 'string' },
      stdout: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      'no-push': { type: 'boolean' },
    },
  });
  if (
    positionals.length !== (action === 'create' ? 1 : 0) ||
    Object.keys(values).some((k) => k !== 'root' && !flags[action].includes(k))
  )
    throw new Error(nativeUsage);
  const root = path.resolve(values.root ?? process.cwd());
  if (action === 'build-all') {
    const result = await buildAllNativePlugins(values.root, {
      release: values.release,
    });
    console.log(
      JSON.stringify(
        {
          root: result.root,
          release: result.release,
          projects: result.projects.map(({ manifest, binary, source, release }) => ({
            id: manifest.id,
            displayName: manifest.displayName,
            binary,
            source,
            release,
          })),
        },
        null,
        2
      )
    );
    return;
  }
  if (action === 'create') {
    console.log(
      await createNativePlugin(positionals[0], values.backend as NativeBackend | undefined, root, {
        sdkRoot: values['sdk-root'],
        pluginId: values.id,
      })
    );
    return;
  }
  if (action === 'schema') {
    const data = JSON.stringify(nativeManifestSchema(), null, 2);
    if (values.stdout) console.log(data);
    else await fs.writeFile(path.join(root, 'guyantools.native.plugin.schema.json'), data + '\n');
    return;
  }
  if (action === 'dev') {
    const session = await devNativePlugin({ rootPath: root, channel: channelFromEnv() });
    console.log('Rust 开发会话已就绪', session.devSession.pluginId, session.sessionPath);
    console.log('在 GuYanTools 中注册并授权该目录，连接开发会话。按 Ctrl+C 停止。');
    return;
  }
  if (action === 'test' || action === 'preview') return runNativePlugin(root, action);
  if (action === 'build') {
    console.log((await buildNativePlugin(root, { release: values.release })).binary);
    return;
  }
  if (action === 'package' || action === 'pack') {
    console.log(JSON.stringify(await packNativePlugin(root)));
    return;
  }
  const manifest = await validateNativePlugin(root, {
    checkEntryFiles: action !== 'publish' && !values.source,
  });
  if (action === 'publish') {
    const config = { ...(await readPublishConfig(root)), rootPath: root };
    console.log(
      JSON.stringify(
        await publish({ config, dryRun: values['dry-run'], noPush: values['no-push'] }),
        null,
        2
      )
    );
    return;
  }
  if (action === 'doctor') {
    const report = await doctor(root, values['host-version'], values.source);
    console.log(JSON.stringify(report, null, 2));
    if (report.errors.length) process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify(manifest));
}

export async function main(args: string[]) {
  const [command, value] = args;
  if (command === 'schema') {
    console.log(
      args.includes('--stdout')
        ? JSON.stringify(manifestSchema(), null, 2)
        : await writeManifestSchema()
    );
    return;
  }
  if (command === 'test') return testPlugin();
  if (command === 'doctor' || command === 'check-api') {
    const index = args.indexOf('--host-version');
    if (index >= 0 && !args[index + 1]) throw new Error('Missing --host-version value');
    const report =
      command === 'doctor'
        ? await doctor(
            process.cwd(),
            index < 0 ? undefined : args[index + 1],
            args.includes('--source')
          )
        : await checkApi(value);
    console.log(JSON.stringify(report, null, 2));
    if (report.errors.length) process.exitCode = 1;
    return;
  }
  if (command === 'create') {
    const name = args
      .slice(1)
      .find((arg, index) => !arg.startsWith('--') && args[index] !== '--framework');
    if (!name) throw new Error('PLUGIN_CREATE_INVALID_NAME');
    const framework =
      args.includes('--framework') && args[args.indexOf('--framework') + 1] === 'react'
        ? 'react'
        : 'vue';
    console.log(
      await createPlugin(name, framework, process.cwd(), {
        remoteWidget: args.includes('--remote-widget'),
      })
    );
    return;
  }
  if (command === 'native') return nativeCommand(args.slice(1));
  if (command === 'dev') {
    const manifest = await validatePlugin(process.cwd(), { checkEntryFiles: false });
    if (manifest.runtime === 'native-ui') return nativeCommand(args);
    console.log(JSON.stringify((await devPlugin({ channel: channelFromEnv() })).session));
    return;
  }
  if (command === 'validate') {
    console.log(JSON.stringify(await validatePlugin()));
    return;
  }
  if (command === 'build') {
    console.log(JSON.stringify(await buildPlugin()));
    return;
  }
  if (command === 'pack') {
    console.log(JSON.stringify(await packPlugin()));
    return;
  }
  if (command === 'publish') {
    const config = await readPublishConfig();
    const mode = args[args.indexOf('--catalog-mode') + 1];
    console.log(
      JSON.stringify(
        await publish({
          config,
          dryRun: args.includes('--dry-run'),
          noPush: args.includes('--no-push'),
          catalogMode: mode === 'pull-request' || mode === 'direct' ? mode : undefined,
        })
      )
    );
    return;
  }
  throw new Error(
    'Usage: guyantools-plugin <create|native|dev|validate|schema|doctor|test|check-api|build|pack|publish>'
  );
}

if (process.argv[1]?.endsWith('index.js')) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
