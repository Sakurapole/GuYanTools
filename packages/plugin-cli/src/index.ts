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

export { manifestSchema, writeManifestSchema, doctor, testPlugin, checkApi };
export { createPlugin } from './commands/create.js';
export { devPlugin } from './commands/dev.js';
export { validatePlugin } from './commands/validate.js';
export { buildPlugin } from './commands/build.js';
export { packPlugin } from './commands/pack.js';
export { publish } from './commands/publish.js';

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
    const name = args.slice(1).find((arg, index) => !arg.startsWith('--') && args[index] !== '--framework');
    if (!name) throw new Error('PLUGIN_CREATE_INVALID_NAME');
    const framework =
      args.includes('--framework') && args[args.indexOf('--framework') + 1] === 'react'
        ? 'react'
        : 'vue';
    console.log(await createPlugin(name, framework, process.cwd(), {
      remoteWidget: args.includes('--remote-widget'),
    }));
    return;
  }
  if (command === 'dev') {
    const address = process.env.GUYANTOOLS_PLUGIN_DEV_CHANNEL_ADDRESS;
    const token = process.env.GUYANTOOLS_PLUGIN_DEV_CHANNEL_TOKEN;
    const channel = address && token ? { address, token } : undefined;
    console.log(JSON.stringify((await devPlugin({ channel })).session));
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
    'Usage: guyantools-plugin <create|dev|validate|schema|doctor|test|check-api|build|pack|publish>'
  );
}

if (process.argv[1]?.endsWith('index.js')) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
