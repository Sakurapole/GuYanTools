import { POOLED_HOST_RANGE } from '@guyantools/plugin-vite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { events, locations, permissions } from '../catalog.js';

const text = { type: 'string', minLength: 1 };
const flag = { type: 'boolean' };
const choice = (...values: string[]) => ({ type: 'string', enum: values });
const list = (items: unknown) => ({ type: 'array', items });
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const noLegacySurface = {
  knowledgeEditors: false,
  iframe: false,
  iframeUrl: false,
  iframeEntry: false,
  iframePath: false,
  iframeSrc: false,
  html: false,
  htmlUrl: false,
  htmlEntry: false,
  htmlPath: false,
  htmlSrc: false,
};
const packagePath = String.raw`^dist/(?!.*[\\:?#%\x00-\x1f])(?:(?![\s/])[^/]+(?<![.\s])/)*(?![\s/])[^/]*`;
const widgetModule = {
  ...text,
  pattern: packagePath + '[.]js$',
  description: '包内 Worker 加载的 JS 模块',
};
const remote = { properties: { render: { const: 'remote' } }, required: ['render'] };
const span = { type: 'integer', minimum: 1, maximum: 12 };
const size = object({ colSpan: span, rowSpan: span }, ['colSpan', 'rowSpan']);
const identity = { id: text, title: text };
const action = { ...identity, commandId: text, when: text };
const widget = {
  ...object(
    {
      ...identity,
      description: text,
      target: choice('home', 'sidebar', 'settings'),
      ...noLegacySurface,
      render: choice('declarative', 'remote'),
      remoteUiVersion: { const: 1 },
      entry: widgetModule,
      pageId: text,
      windowId: text,
      layout: choice('fixed', 'responsive'),
      size,
      minSize: size,
      maxSize: size,
      responsiveSizes: object({ narrow: size, standard: size, wide: size }),
      dataCommandId: text,
      actionId: text,
      actionLabel: text,
      actions: list(
        object({ id: text, label: text, commandId: text }, ['id', 'label', 'commandId'])
      ),
    },
    ['id', 'title']
  ),
  allOf: [
    {
      if: remote,
      then: {
        properties: {
          target: { const: 'home' },
          entry: widgetModule,
          dataCommandId: false,
          actionId: false,
          actionLabel: false,
          actions: false,
        },
        required: ['target', 'entry', 'remoteUiVersion'],
      },
      else: { properties: { remoteUiVersion: false } },
    },
    {
      if: { properties: { render: { const: 'declarative' } } },
      then: { properties: { entry: false } },
    },
    {
      if: { properties: { layout: { const: 'fixed' } }, required: ['layout'] },
      then: { required: ['size'], not: { required: ['responsiveSizes'] } },
    },
  ],
};
const types = ['string', 'number', 'integer', 'boolean', 'array', 'object'];
const command = object(
  {
    ...identity,
    description: text,
    keywords: list(text),
    mode: choice('action', 'view', 'background'),
    visibility: choice('public', 'internal', 'context', 'widget', 'background', 'automation'),
    arguments: list(
      object(
        {
          name: text,
          type: choice(...types),
          label: text,
          required: flag,
          description: text,
          min: { type: 'number' },
          max: { type: 'number' },
        },
        ['name', 'type']
      )
    ),
    resultType: choice(...types, 'void'),
    cancellable: flag,
    idempotent: flag,
    timeoutMs: { type: 'integer', minimum: 1 },
  },
  ['id', 'title']
);
export const contributionSchemas = {
  aiTools: list(
    object({ ...identity, description: text, commandId: text, effect: choice('read', 'action') }, [
      'id',
      'title',
      'description',
      'commandId',
      'effect',
    ])
  ),
  windows: list(
    object(
      {
        id: text,
        title: text,
        pageId: text,
        width: { type: 'integer', minimum: 240 },
        height: { type: 'integer', minimum: 240 },
        minWidth: { type: 'integer', minimum: 240 },
        minHeight: { type: 'integer', minimum: 240 },
      },
      ['id', 'title', 'pageId']
    )
  ),
  pages: list(
    object(
      {
        ...identity,
        ...noLegacySurface,
        entry: false,
        render: choice('remote'),
        routePath: text,
        openMode: choice('main', 'window', 'both'),
      },
      ['id', 'title']
    )
  ),
  widgets: list(widget),
  commands: list(command),
  events: list(object({ event: choice(...events), commandId: text }, ['event', 'commandId'])),
  extensions: list(
    object({ ...action, location: choice(...locations), order: { type: 'integer' } }, [
      'id',
      'location',
      'title',
      'commandId',
    ])
  ),
  quickLaunch: list(
    object({ ...action, keywords: list(text), dynamic: flag, match: { type: 'object' } }, [
      'id',
      'title',
      'commandId',
      'match',
    ])
  ),
  menus: list(object(action)),
  shortcuts: list(object({ ...action, accelerator: text })),
  backgroundTasks: list(object({ ...action, intervalSeconds: { type: 'integer' } })),
};
export function manifestSchema() {
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'GuYanTools Plugin Manifest',
    allOf: ['pages', 'windows', 'widgets'].map((field) => ({
      if: {
        required: ['contributes'],
        properties: {
          contributes: { required: [field], properties: { [field]: { minItems: 1 } } },
        },
      },
      then: { properties: { permissions: { contains: { const: 'ui.contribute' } } } },
    })),
    ...object(
      {
        $schema: text,
        ...noLegacySurface,
        schemaVersion: { const: '1.1' },
        id: { ...text, pattern: '^[a-z0-9][a-z0-9.-]*$' },
        name: text,
        displayName: text,
        version: text,
        description: { type: 'string' },
        pluginApiVersion: text,
        uiApiVersion: text,
        hostVersionRange: { ...text, pattern: POOLED_HOST_RANGE.source },
        trustLevel: { const: 'sandboxed' },
        runtime: { const: 'worker' },
        workerRuntime: { const: 'pooled' },
        executionApiVersion: { const: 1 },
        nativeUi: false,
        isolation: false,
        dev: false,
        devServer: false,
        uiUrl: false,
        workerUrl: false,
        sessionToken: false,
        ui: object(
          {
            ...noLegacySurface,
            theme: choice('guyantools'),
            components: text,
            showDevToolsButton: flag,
          },
          ['theme', 'components']
        ),
        entry: {
          ...object({ worker: { const: 'dist/worker.js' } }, ['worker']),
          additionalProperties: false,
        },
        bundledProcesses: {
          type: 'object',
          minProperties: 1,
          maxProperties: 8,
          additionalProperties: {
            type: 'object',
            properties: {
              external: { type: 'boolean' },
              platforms: {
                type: 'object',
                minProperties: 1,
                additionalProperties: { type: 'string' },
              },
              sha256: {
                type: 'object',
                minProperties: 1,
                additionalProperties: { type: 'string' },
              },
              flags: { type: 'array', maxItems: 64, items: { type: 'string' } },
            },
            required: ['platforms', 'sha256'],
            additionalProperties: false,
          },
        },
        permissions: {
          ...list(choice(...permissions)),
          uniqueItems: true,
          description: '沙箱宿主权限',
        },
        capabilities: list(
          object({ id: text, kind: text, operations: list(text) }, ['id', 'kind', 'operations'])
        ),
        dependencies: list({ type: 'object' }),
        keepAlive: flag,
        idleTimeoutMs: { type: 'integer' },
        activationEvents: list({
          ...text,
          examples: ['onStartup', 'onCommand', 'onPage', 'onWidgetVisible', 'onEvent'],
        }),
        settings: {
          type: 'object',
          additionalProperties: object(
            {
              title: text,
              type: choice('string', 'number', 'boolean', 'select'),
              description: text,
              default: {},
              options: list(object({ label: text, value: text })),
            },
            ['type', 'title']
          ),
        },
        contributes: { ...object(contributionSchemas), additionalProperties: false },
      },
      [
        'schemaVersion',
        'id',
        'name',
        'displayName',
        'version',
        'runtime',
        'workerRuntime',
        'executionApiVersion',
        'hostVersionRange',
        'trustLevel',
        'entry',
        'permissions',
        'capabilities',
      ]
    ),
  };
}
export async function writeManifestSchema(root = process.cwd()) {
  const file = path.join(root, 'guyantools.plugin.schema.json');
  await fs.writeFile(file, JSON.stringify(manifestSchema(), null, 2) + '\n');
  return file;
}
