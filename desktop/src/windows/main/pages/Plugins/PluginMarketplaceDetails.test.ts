// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { mount, enableAutoUnmount, flushPromises } from '@vue/test-utils';
import type {
  MarketplaceListing,
  MarketplaceOverview,
  MarketplaceRelease,
} from '@/contracts/plugin_marketplace_management';
import PluginMarketplaceDetails from './PluginMarketplaceDetails.vue';
import PluginMarketplaceFeedback from './PluginMarketplaceFeedback.vue';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
import UiButton from '../../components/ui/UiButton.vue';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());
function fixture() {
  const api = {
    getMarketplaceScreenshot: vi.fn().mockResolvedValue('data:image/png;base64,iVBORw0KGgo='),
    setMarketplacePolicy: vi.fn(),
    submitMarketplaceFeedback: vi.fn().mockResolvedValue({ receiptId: 'ok' }),
  };
  vi.stubGlobal('pluginHostApi', api);
  const release: MarketplaceRelease = {
    id: 'demo',
    name: 'Fixture',
    repository: 'https://repository.invalid',
    ref: 'main',
    refType: 'branch',
    resolvedCommit: 'a'.repeat(40),
    channel: 'stable',
    version: '2.0.0',
    compatibility: 'compatible',
    screenshots: ['https://image.invalid/preview.png'],
    changelog: 'Second release',
  };
  const listing: MarketplaceListing = {
    pluginId: 'demo',
    releases: [
      release,
      {
        ...release,
        resolvedCommit: 'b'.repeat(40),
        downgrade: true,
        version: '1.0.0',
        changelog: 'First release',
      },
    ],
    policy: { strategy: 'manual', channel: 'stable' },
    receipts: [],
    updateAvailable: true,
    rating: { average: 4.5, count: 3 },
  };
  const market: MarketplaceOverview = {
    marketplaceId: 'example',
    catalogSha256: 'abc',
    ref: 'main',
    source: 'https://catalog.invalid',
    options: { serviceUrl: 'https://feedback.invalid' },
    refreshedAt: '2026-01-01',
    fromCache: true,
    signature: 'signed',
    listings: [listing],
  };
  const wrapper = mount(PluginMarketplaceDetails, { props: { listing, market } });
  const button = (text: string) =>
    wrapper.findAllComponents(UiButton).find((item) => item.text() === text)!;
  return { api, wrapper, listing, market, button };
}
describe('marketplace detail drawer', () => {
  it('only switches from a local installation after confirmation and resets stale consent', async () => {
    const { listing, wrapper, button } = fixture();
    const installed = {
      manifest: { id: 'demo', version: '1.2.0', runtime: 'worker', trustLevel: 'sandboxed' },
      installSource: { type: 'local' },
      updatedAt: 'first',
    } as InstalledPluginRecord;
    const release = {
      ...listing.releases[0],
      packageUrl: 'https://github.com/example/plugin/releases/download/v2/plugin.zip',
      runtime: 'worker' as const,
      trustLevel: 'sandboxed' as const,
    };
    await wrapper.setProps({ installed, listing: { ...listing, releases: [release] } });
    expect(button('切换到市场版').props('disabled')).toBe(true);
    wrapper
      .findAllComponents(UiCheckbox)
      .find((item) => item.text().includes('本地目录'))!
      .vm.$emit('update:modelValue', true);
    await flushPromises();
    expect(button('切换到市场版').props('disabled')).toBe(false);
    await button('切换到市场版').trigger('click');
    expect(wrapper.emitted('install')?.[0]?.[2]).toEqual({
      type: 'local',
      version: '1.2.0',
      updatedAt: 'first',
    });
    await wrapper.setProps({ installed: { ...installed, updatedAt: 'changed' } });
    expect(button('切换到市场版').props('disabled')).toBe(true);
  });
  it('labels provenance and loads screenshots only on request', async () => {
    const { wrapper, button, api } = fixture();
    expect(wrapper.text()).toContain('离线缓存');
    expect(wrapper.text()).toContain('公钥未受信任');
    expect(wrapper.text()).toContain('3 条目录评分');
    expect(wrapper.text()).toContain('Second release');
    expect(api.getMarketplaceScreenshot).not.toHaveBeenCalled();
    await button('加载截图 1').trigger('click');
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toMatch(/^data:image\/png/);
    expect(api.getMarketplaceScreenshot).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 0,
        version: '2.0.0',
        marketplaceId: 'example',
        catalogSha256: 'abc',
      })
    );
  });
  it('requires downgrade consent after selecting a historical version', async () => {
    const { wrapper, button } = fixture();
    wrapper.getComponent(UiSelect).vm.$emit('update:modelValue', '1.0.0');
    await flushPromises();
    expect(wrapper.text()).toContain('First release');
    expect(button('降级').props('disabled')).toBe(true);
    wrapper.getComponent(UiCheckbox).vm.$emit('update:modelValue', true);
    await flushPromises();
    expect(button('降级').props('disabled')).toBe(false);
    await button('降级').trigger('click');
    expect(wrapper.emitted('install')?.[0]).toEqual([
      expect.objectContaining({ version: '1.0.0' }),
      true,
    ]);
  });
  it('saves a version lock together with the pinned commit', async () => {
    const { wrapper, api, button } = fixture();
    wrapper.getComponent(UiCheckbox).vm.$emit('update:modelValue', true);
    await button('保存更新策略').trigger('click');
    expect(api.setMarketplacePolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginId: 'demo',
        policy: {
          strategy: 'manual',
          channel: 'stable',
          locked: { version: '2.0.0', resolvedCommit: 'a'.repeat(40) },
        },
      })
    );
  });
  it('keeps local submissions local and requires explicit destination consent', async () => {
    const { wrapper, button, api } = fixture();
    const feedback = wrapper.getComponent(PluginMarketplaceFeedback);
    feedback.getComponent(UiSelect).vm.$emit('update:modelValue', 4);
    feedback.getComponent(UiTextarea).vm.$emit('update:modelValue', 'Synthetic note');
    await flushPromises();
    expect(button('发送评分').props('disabled')).toBe(true);
    await button('保存到本机').trigger('click');
    await flushPromises();
    expect(api.submitMarketplaceFeedback.mock.calls[0][0].destination).toBeUndefined();
    feedback.getComponent(UiSelect).vm.$emit('update:modelValue', 5);
    feedback.getComponent(UiCheckbox).vm.$emit('update:modelValue', true);
    await flushPromises();
    await button('发送评分').trigger('click');
    expect(api.submitMarketplaceFeedback).toHaveBeenLastCalledWith(
      expect.objectContaining({ destination: 'https://feedback.invalid', rating: 5 })
    );
  });
});
