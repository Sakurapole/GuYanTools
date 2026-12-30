// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { getPluginPageDescriptors } from '../Plugins/plugin_page_links';
import { isKnowledgeDraftPlugin, listKnowledgeDraftPages } from './knowledge_plugin_entry';

const names = ['knowledge-text', 'knowledge-drawio', 'knowledge-excalidraw'];
function setup() {
  const records = names.map((name): InstalledPluginRecord => {
    const manifest = JSON.parse(
      readFileSync('../examples/' + name + '/guyantools.plugin.json', 'utf8')
    );
    return {
      manifest,
      approvedPermissions: manifest.permissions,
      enabled: true,
      status: 'enabled',
      installSource: { type: 'builtin', value: name },
    } as InstalledPluginRecord;
  });
  const pages = records.flatMap((record) => getPluginPageDescriptors(record, []));
  const unsubscribe = vi.fn();
  const api = {
    listPlugins: vi.fn(async () => records),
    listPages: vi.fn(async () => pages),
    onContributionsChanged: vi.fn(() => unsubscribe),
    mountRemotePage: vi.fn(),
    mountPage: vi.fn(),
    mountKnowledgeEditor: vi.fn(),
  };
  vi.stubGlobal('pluginHostApi', api);
  const knowledge = { getPage: vi.fn(), updatePage: vi.fn(), getAsset: vi.fn() };
  vi.stubGlobal('knowledgeApi', knowledge);
  return { records, pages, api, unsubscribe, knowledge };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('does not list formal knowledge editors as draft-only standalone pages', async () => {
  const { pages, api } = setup();
  expect(pages).toEqual([]);
  expect(names.every((name) => isKnowledgeDraftPlugin('guyantools.' + name))).toBe(true);
  expect(await listKnowledgeDraftPages(api)).toEqual([]);
});

it('rejects legacy runtimes, disabled records, missing permission and document links', async () => {
  const { api, records } = setup();
  records[0].manifest.workerRuntime = 'browser';
  records[1].enabled = false;
  records[2].approvedPermissions = ['ui.contribute'];
  expect(await listKnowledgeDraftPages(api)).toEqual([]);
  records[1].enabled = true;
  expect(await listKnowledgeDraftPages(api)).toEqual([]);
  expect(isKnowledgeDraftPlugin('third.party')).toBe(false);
});
