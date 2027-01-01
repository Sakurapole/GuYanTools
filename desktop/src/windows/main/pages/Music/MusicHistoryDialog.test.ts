import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import type { MusicHistory, MusicSourceInfo } from '@/contracts/music';
import MusicHistoryDialog from './MusicHistoryDialog.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

const source: MusicSourceInfo = {
  id: 'demo',
  displayName: '平台',
  capabilities: ['history.song', 'history.album', 'history.day', 'history.week', 'auth'],
};
const track = {
  ref: 'demo:7',
  sourceId: 'demo',
  sourceSongId: '7',
  title: '雨天',
  artists: [{ name: '小林' }],
  availability: 'playable' as const,
};
function open(mode: 'listening' | 'recent', getSourceHistory = vi.fn()) {
  vi.stubGlobal('musicApi', { getSourceHistory });
  return mount(MusicHistoryDialog, {
    props: { source, mode, suspended: false },
    global: {
      stubs: {
        UiDialog: { template: '<main><slot/></main>' },
        UiIconButton: { template: '<button><slot/></button>' },
        UiButton: { template: '<button><slot/></button>' },
        UiScrollbar: { template: '<section><slot/></section>' },
        MusicArtwork: true,
        MusicIcon: true,
      },
    },
  });
}

describe('music history dialog', () => {
  it('ignores a late report after changing period and keeps play counts and source songs together', async () => {
    const delayed = Promise.withResolvers<MusicHistory>();
    const get = vi
      .fn()
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValueOnce({
        listenSeconds: 3660,
        listenCount: 33,
        partial: true,
        rows: [{ song: track, playCount: 6 }],
      });
    const page = open('listening', get);
    expect(page.findAll('nav button')).toHaveLength(2);
    await page.findAll('nav button')[1].trigger('click');
    await flushPromises();
    delayed.resolve({ rows: [] });
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith('demo', 'week');
    expect(page.get('.metrics').text()).toContain('1 小时 1 分');
    expect(page.get('.partial').text()).toContain('部分数据');
    expect(page.get('.history-row').text()).toContain('6 次');
    await page.get('.history-row').trigger('click');
    expect(page.emitted('play')).toEqual([[[track], 0]]);
  });
  it('keeps history empty on auth errors, re-reads after login and opens album records', async () => {
    const album = { id: '11', sourceId: 'demo', title: '专辑', kind: 'album' };
    const get = vi
      .fn()
      .mockRejectedValueOnce(new Error('auth-required'))
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ collection: album }] });
    const page = open('recent', get);
    await flushPromises();
    await page.get('[role=alert] button').trigger('click');
    expect(page.emitted('login')).toEqual([['demo']]);
    await page.setProps({ suspended: true });
    await page.setProps({ suspended: false });
    await flushPromises();
    expect(page.text()).toContain('暂无播放记录');
    await page.findAll('nav button')[1].trigger('click');
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith('demo', 'album');
    await page.get('.history-row').trigger('click');
    expect(page.emitted('open')).toEqual([[album]]);
  });
  it('skips unavailable rows in the play queue and shows the playback date', async () => {
    const page = open(
      'recent',
      vi
        .fn()
        .mockResolvedValue({
          rows: [
            { song: { ...track, availability: 'unavailable' } },
            { song: track, playedAt: 1700000000000 },
          ],
        })
    );
    await flushPromises();
    expect(page.get('time').text()).toContain('2023');
    const rows = page.findAll('.history-row');
    expect(rows[0].attributes('disabled')).toBeDefined();
    await rows[1].trigger('click');
    expect(page.emitted('play')).toEqual([[[track], 0]]);
  });
});
