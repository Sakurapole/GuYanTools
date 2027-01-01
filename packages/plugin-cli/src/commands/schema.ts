import { POOLED_HOST_RANGE } from '@guyantools/plugin-vite';
import {
  AUTOHOTKEY_SCRIPT_ID,
  AUTOHOTKEY_SCRIPT_PATH,
  browserModes,
  browserTriggers,
} from '@guyantools/plugin-sdk';
import fs from 'node:fs/promises';
import path from 'node:path';
import { events, locations, permissions } from '../catalog.js';

const text = { type: 'string', minLength: 1 };
const flag = { type: 'boolean' };
const choice = (...values: string[]) => ({ type: 'string', enum: values });
const list = (items: unknown) => ({ type: 'array', items });
const object = (
  properties: Record<string, unknown>,
  required: string[] = [],
  extra: Record<string, unknown> = {}
) => ({
  type: 'object',
  properties,
  required,
  ...extra,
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
const mainWindowAnchor = choice(
  'top-left',
  'top-center',
  'top-right',
  'center-left',
  'center',
  'center-right',
  'bottom-left',
  'bottom-center',
  'bottom-right'
);
const mainWindowCoordinate = { type: 'number', minimum: -32768, maximum: 32768 };
const mainWindowOffset = {
  ...object({ x: mainWindowCoordinate, y: mainWindowCoordinate }),
  additionalProperties: false,
};
const mainWindowPosition = {
  oneOf: [
    {
      ...object(
        {
          mode: { const: 'anchor' },
          anchor: mainWindowAnchor,
          offset: mainWindowOffset,
        },
        ['anchor']
      ),
      additionalProperties: false,
    },
    {
      ...object({ mode: { const: 'absolute' }, x: mainWindowCoordinate, y: mainWindowCoordinate }, [
        'mode',
        'x',
        'y',
      ]),
      additionalProperties: false,
    },
  ],
};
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
      actionIconPath: { ...text, pattern: String.raw`^[Mm][A-Za-z0-9\s.,+-]{1,511}$` },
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
      if: { required: ['actionIconPath'] },
      then: {
        properties: {
          render: { const: 'declarative' },
          target: { const: 'home' },
          actions: false,
          dataCommandId: false,
          pageId: false,
          windowId: false,
        },
        required: ['actionId'],
      },
    },
    {
      if: { properties: { layout: { const: 'fixed' } }, required: ['layout'] },
      then: { required: ['size'], not: { required: ['responsiveSizes'] } },
    },
  ],
};
export function desktopWidgetsSchema(native: boolean) {
  const desktopWidget = object(
    {
      id: { ...text, pattern: '^[a-z0-9][a-z0-9.-]*$', maxLength: 128 },
      title: { ...text, pattern: String.raw`\S` },
      description: text,
      render: native ? choice('native', 'card') : choice('remote', 'declarative', 'card'),
      card: object(
        {
          initial: object(
            {
              value: { type: 'string', maxLength: 64 },
              message: { type: 'string', maxLength: 256 },
              body: { type: 'string', maxLength: 3000 },
              progress: { type: 'integer', minimum: 0, maximum: 100 },
              refreshAfterMs: { type: 'integer', minimum: 1000, maximum: 86400000 },
              rows: {
                ...list(
                  object(
                    {
                      label: { type: 'string', maxLength: 64 },
                      value: { type: 'string', maxLength: 128 },
                      progress: { type: 'integer', minimum: 0, maximum: 100 },
                    },
                    ['label', 'value'],
                    { additionalProperties: false }
                  )
                ),
                maxItems: 6,
              },
            },
            [],
            { additionalProperties: false }
          ),
          textLabel: { ...text, maxLength: 32 },
          actions: {
            ...list(
              object(
                {
                  id: { ...text, pattern: '^[a-z0-9][a-z0-9.-]{0,63}$' },
                  label: { ...text, maxLength: 24 },
                },
                ['id', 'label'],
                { additionalProperties: false }
              )
            ),
            minItems: 1,
            maxItems: 3,
          },
        },
        [],
        { additionalProperties: false }
      ),
      windowId: text,
      entry: {
        ...text,
        pattern: String.raw`^dist/(?!.*[\\:?#%\x00-\x1f])(?:(?![\s/])[^/]+(?<![.\s])/)*(?![\s/])[^/]*\.js$`,
      },
      size,
      minSize: size,
      maxSize: size,
      alwaysOnTop: flag,
      clickThrough: flag,
      dataCommandId: text,
      actionId: text,
      actionLabel: text,
    },
    ['id', 'title', 'render'],
    {
      additionalProperties: false,
      oneOf: [
        {
          properties: {
            render: { const: 'native' },
            card: false,
            entry: false,
            dataCommandId: false,
            actionId: false,
            actionLabel: false,
          },
          required: ['windowId'],
        },
        {
          properties: {
            render: { const: 'remote' },
            windowId: false,
            card: false,
            dataCommandId: false,
            actionId: false,
            actionLabel: false,
          },
          required: ['entry'],
        },
        {
          properties: {
            render: { const: 'declarative' },
            entry: false,
            windowId: false,
            card: false,
          },
        },
        {
          properties: {
            render: { const: 'card' },
            entry: false,
            actionLabel: false,
            title: { ...text, maxLength: 32 },
            alwaysOnTop: { const: false },
            windowId: native ? text : false,
          },
          required: native ? ['card', 'windowId'] : ['card'],
          allOf: [
            {
              if: { required: ['actionId'] },
              then: { properties: { card: { required: ['actions'] } } },
              else: { properties: { card: { properties: { actions: false } } } },
            },
            {
              if: { not: { required: ['dataCommandId'] } },
              then: {
                properties: {
                  card: {
                    required: ['initial'],
                    properties: { initial: { properties: { refreshAfterMs: false } } },
                  },
                },
              },
            },
          ],
        },
      ],
    }
  );
  return { ...list(desktopWidget), maxItems: 32 };
}
const types = ['string', 'number', 'integer', 'boolean', 'array', 'object'];
const command = object(
  {
    ...identity,
    description: text,
    keywords: list(text),
    mode: choice('action', 'view', 'background'),
    visibility: choice(
      'public',
      'internal',
      'context',
      'widget',
      'tray',
      'browser',
      'main-window',
      'background',
      'automation'
    ),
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
const trayStyle = {
  ...object({
    tone: choice('neutral', 'accent', 'success', 'warning', 'danger'),
    density: choice('compact', 'comfortable'),
    width: choice('narrow', 'regular', 'wide'),
    accent: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
  }),
  additionalProperties: false,
};
const trayBase = { id: text, description: text, icon: text, style: trayStyle };
const trayAction = { ...trayBase, label: text, commandId: text, payload: { type: 'object' } };
const trayItems = { ...list({ $ref: '#/definitions/trayNode' }), minItems: 1, maxItems: 32 };
const trayEntry = (kind: string, props: Record<string, unknown>, required: string[] = []) => ({
  ...object({ kind: { const: kind }, ...props }, ['kind', 'id', ...required]),
  additionalProperties: false,
});
const trayNumber = { type: 'number' };
const trayCommand = ['label', 'commandId'];
const trayControls = {
  ...list({
    oneOf: [
      trayEntry('action', trayAction, trayCommand),
      trayEntry('toggle', { ...trayAction, value: flag }, trayCommand),
      trayEntry(
        'select',
        {
          ...trayAction,
          value: text,
          options: {
            ...list(object({ label: text, value: text }, ['label', 'value'])),
            minItems: 1,
            maxItems: 32,
          },
        },
        [...trayCommand, 'options']
      ),
      trayEntry(
        'slider',
        {
          ...trayAction,
          value: trayNumber,
          min: trayNumber,
          max: trayNumber,
          step: { ...trayNumber, exclusiveMinimum: 0 },
          unit: text,
        },
        [...trayCommand, 'min', 'max']
      ),
    ],
  }),
  minItems: 1,
  maxItems: 16,
};
const trayNode = {
  oneOf: [
    trayEntry('separator', { id: text }),
    trayEntry('item', trayAction, trayCommand),
    trayEntry('submenu', { ...trayBase, label: text, defaultExpanded: flag, items: trayItems }, [
      'label',
      'items',
    ]),
    trayEntry(
      'card',
      {
        ...trayBase,
        title: text,
        collapsible: flag,
        defaultExpanded: flag,
        stateCommandId: text,
        layout: choice('stack', 'grid'),
        controls: trayControls,
      },
      ['title', 'controls']
    ),
  ],
};
export const contributionSchemas = {
  browser: list(
    object(
      {
        id: text,
        title: text,
        trigger: choice(...browserTriggers),
        mode: choice(...browserModes),
        commandId: text,
        fields: list(text),
        sites: list(text),
      },
      ['id', 'trigger', 'mode', 'commandId', 'fields']
    )
  ),
  knowledgeEditors: list(
    object(
      {
        ...identity,
        ...noLegacySurface,
        pageId: text,
        workerRequired: flag,
        capabilities: {
          ...list(choice('open', 'edit', 'save', 'export', 'derive')),
          contains: { const: 'open' },
        },
        formats: list(
          object(
            {
              id: text,
              displayName: text,
              extensions: { ...list(text), minItems: 1 },
              mimeTypes: list(text),
              capabilities: list(choice('open', 'preview', 'import', 'export')),
            },
            ['id', 'displayName', 'extensions']
          )
        ),
      },
      ['id', 'title', 'pageId', 'workerRequired', 'formats', 'capabilities']
    )
  ),
  tray: { ...object({ items: trayItems }, ['items']), additionalProperties: false },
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
  desktopWidgets: desktopWidgetsSchema(false),
  commands: list(command),
  events: list(object({ event: choice(...events), commandId: text }, ['event', 'commandId'])),
  extensions: list(
    object(
      {
        ...action,
        location: choice(...locations),
        order: { type: 'integer' },
        icon: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,47}$' },
        content: object({ root: { type: 'object', required: ['id', 'tag'] } }, ['root']),
        position: mainWindowPosition,
      },
      ['id', 'location', 'title', 'commandId'],
      {
        allOf: [
          {
            if: { properties: { location: { const: 'main.floating' } } },
            then: {},
            else: { properties: { position: false } },
          },
        ],
      }
    )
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
  backgroundTasks: list(
    object(
      { ...identity, schedule: { type: 'string', pattern: '^every:[1-9][0-9]*m$' } },
      ['id', 'title', 'schedule'],
      { additionalProperties: false }
    )
  ),
  splashAnimations: list(
    object(
      {
        id: { ...text, pattern: '^[a-z0-9][a-z0-9._-]{0,63}$' },
        title: text,
        description: text,
        entry: { type: 'string', pattern: '^\\.?([a-zA-Z0-9_-]+/)*[a-zA-Z0-9_.-]+\\.html?$' },
        editable: { type: 'boolean' },
        editorPageId: text,
        effect: choice('voxel', 'orbit', 'aurora'),
        primaryColor: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        secondaryColor: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        logo: text,
        tagline: text,
      },
      ['id', 'title', 'entry'],
      {
        if: { required: ['editorPageId'] },
        then: { required: ['editable'], properties: { editable: { const: true } } },
      }
    )
  ),
};
export const mainWindowApprovalSchema = {
  if: {
    required: ['contributes'],
    properties: {
      contributes: {
        required: ['extensions'],
        properties: {
          extensions: {
            contains: {
              required: ['location'],
              properties: { location: { const: 'main.floating' } },
            },
          },
        },
      },
    },
  },
  then: {
    properties: {
      permissions: {
        allOf: ['ui.main-window', 'ui.contribute', 'commands.execute'].map((grant) => ({
          contains: { const: grant },
        })),
      },
    },
  },
};
export function manifestSchema() {
  const autoHotkeyGrant = { contains: { const: 'autohotkey.execute' } };
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'GuYanTools Plugin Manifest',
    definitions: { trayNode },
    allOf: [
      {
        oneOf: [
          { required: ['autoHotkey'], properties: { permissions: autoHotkeyGrant } },
          {
            not: { required: ['autoHotkey'] },
            properties: { permissions: { not: autoHotkeyGrant } },
          },
        ],
      },
      mainWindowApprovalSchema,
      {
        if: {
          required: ['contributes'],
          properties: {
            contributes: {
              required: ['splashAnimations'],
              properties: {
                splashAnimations: {
                  contains: { required: ['editable'], properties: { editable: { const: true } } },
                },
              },
            },
          },
        },
        then: { properties: { permissions: { contains: { const: 'storage.self' } } } },
      },
      {
        if: { required: ['contributes'], properties: { contributes: { required: ['tray'] } } },
        then: {
          properties: {
            permissions: {
              allOf: ['ui.tray', 'commands.execute'].map((grant) => ({
                contains: { const: grant },
              })),
            },
          },
        },
      },
      ...['pages', 'windows', 'widgets', 'desktopWidgets', 'splashAnimations'].map((field) => ({
        if: {
          required: ['contributes'],
          properties: {
            contributes: { required: [field], properties: { [field]: { minItems: 1 } } },
          },
        },
        then: { properties: { permissions: { contains: { const: 'ui.contribute' } } } },
      })),
    ],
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
        autoHotkey: object(
          {
            scripts: {
              type: 'object',
              minProperties: 1,
              maxProperties: 8,
              propertyNames: { pattern: AUTOHOTKEY_SCRIPT_ID.source },
              additionalProperties: object(
                {
                  path: { ...text, maxLength: 200, pattern: AUTOHOTKEY_SCRIPT_PATH.source },
                  sha256: { ...text, pattern: '^[a-fA-F0-9]{64}$' },
                },
                ['path', 'sha256'],
                { additionalProperties: false }
              ),
            },
          },
          ['scripts'],
          { additionalProperties: false }
        ),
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
