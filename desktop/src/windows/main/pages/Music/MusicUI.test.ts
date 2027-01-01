// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, shallowMount, type VueWrapper } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import MusicPage from './MusicPage.vue';
import MusicPlaylistDialog from './MusicPlaylistDialog.vue';
import MusicTrackList from './MusicTrackList.vue';
import type { MusicCollections, MusicPlaylist, MusicSong } from '@/contracts/music';
import type { RemoteSectionState } from './useRemoteMusicSource';
import MusicControls from './MusicControls.vue';
import MusicLibraryHome from './MusicLibraryHome.vue';
import {
  artworkCacheVersion,
  rememberLoadedArtwork,
  resetArtworkPreloadCache,
} from './artworkPreload';

const uiStubs = {
  UiButton: { template: '<div class="stub-btn"><slot name="prefix" /><slot /></div>' },
  UiIconButton: { template: '<div class="stub-icon-btn"><slot /></div>' },
  UiScrollbar: { template: '<div class="stub-scroll"><slot /></div>' },
  UiInput: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<div class="stub-input"><slot name="prefix" /></div>',
  },
  UiRange: {
    props: ['modelValue', 'max'],
    emits: ['change'],
    template: '<div class="stub-range" />',
  },
};

function song(id: string, title: string, artist = '星尘'): MusicSong {
  return {
    ref: `local:${id}`,
    sourceId: 'local',
    sourceSongId: id,
    title,
    artists: [{ name: artist }],
    durationMs: 310_000,
    availability: 'playable',
  };
}

function makeCollections(): MusicCollections {
  const starPlaylist: MusicPlaylist = {
    id: 'pl-star',
    name: '星尘',
    description: '故燕南离',
    tags: ['国创'],
    items: [song('1', '秋色'), song('2', '若能在二十世纪相遇')],
  };
  return {
    version: 1,
    favorites: {
      id: 'favorites',
      name: '我的喜欢',
      description: '',
      tags: [],
      items: [song('fav-1', '白露')],
    },
    playlists: [starPlaylist],
    recent: [song('rec-1', '日术')],
  };
}

function emptyRemoteState(): RemoteSectionState {
  return {
    items: [],
    loading: false,
    error: '',
    needsAuth: false,
    loaded: true,
  };
}

function baseProps(overrides: Record<string, unknown> = {}) {
  return {
    collections: makeCollections(),
    local: [song('loc-1', '旧忆')],
    queue: { items: [] as MusicSong[], currentIndex: -1, version: 0, loopMode: 'off' as const },
    currentSong: null as MusicSong | null,
    playing: false,
    liked: new Set<string>(),
    sources: [
      {
        id: 'netease',
        displayName: '网易云音乐',
        shortName: '网易云',
        capabilities: ['search', 'auth', 'library'] as const,
      },
    ],
    activeSource: 'guyan',
    pillarMode: 'library' as const,
    searchSourceId: 'netease',
    searchQuery: '',
    searchResults: [] as MusicSong[],
    searchLoading: false,
    searchError: '',
    searchHasMore: false,
    remoteSectionState: emptyRemoteState(),
    remoteSection: 'playlists' as const,
    finiteWall: false,
    ...overrides,
  };
}

let wrapper: VueWrapper | undefined;

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  resetArtworkPreloadCache();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  delete (window as { musicApi?: unknown }).musicApi;
});

describe('virtual track rows', () => {
  it('maps the forwarded viewport scroll to the full song index and bounds the DOM', async () => {
    const items = Array.from({ length: 2000 }, (_, i) => song(String(i), 'Track ' + i));
    wrapper = mount(MusicTrackList, {
      props: { items, label: '歌单曲目' },
      global: { stubs: uiStubs },
    });
    const viewport = document.createElement('div');
    viewport.scrollTop = 6400;
    const scroll = new Event('scroll');
    viewport.dispatchEvent(scroll);
    wrapper
      .get('.stub-scroll')
      .element.dispatchEvent(new CustomEvent('scroll', { detail: scroll }));
    await flushPromises();
    expect(wrapper.findAll('.pillar-track-row').length).toBeLessThan(20);
    const row = wrapper.get('[aria-posinset="130"] .track-play');
    expect(row.text()).toContain('Track 129');
    await row.trigger('click');
    expect(wrapper.emitted('play')).toEqual([[129]]);
  });
});

describe('local and source destinations', () => {
  const track = { ...song('7', '夏日'), sourceId: 'netease', ref: 'netease:7' };
  const source = {
    id: 'netease',
    displayName: '网易云音乐',
    capabilities: ['auth', 'library', 'mutations'] as const,
  };
  const save = vi.fn(async (_request: unknown): Promise<void> => {});
  function open(mode: 'like' | 'add') {
    save.mockClear();
    const api = {
      getSourceAuthState: vi.fn().mockResolvedValue({ status: 'signed-in', accountId: '42' }),
      getSourceFavorite: vi.fn().mockResolvedValue(true),
      listSourceCollections: vi
        .fn()
        .mockResolvedValueOnce({
          items: [{ sourceId: 'netease', kind: 'playlist', id: '1', title: '只读' }],
          nextOffset: 100,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: [
            { sourceId: 'netease', kind: 'playlist', id: '2', title: '可写', writable: true },
            { sourceId: 'qqmusic', kind: 'playlist', id: '3', title: '其他平台', writable: true },
          ],
          hasMore: false,
        }),
      mutateSourceCollection: vi.fn().mockResolvedValue(undefined),
    };
    Object.assign(window, { musicApi: api });
    wrapper = mount(MusicPlaylistDialog, {
      props: { dialog: { mode, song: track }, source, collections: makeCollections(), save },
      global: { stubs: { ...uiStubs, UiDialog: { template: '<div><slot /></div>' } } },
    });
    return api;
  }

  it('paginates the original source and only offers writable destinations on that source', async () => {
    const api = open('add');
    expect(wrapper!.text()).toContain('新建本地歌单');
    await wrapper!.get('.targets .stub-btn:last-child').trigger('click');
    await flushPromises();
    expect(api.listSourceCollections).toHaveBeenLastCalledWith('netease', 'playlists', {
      limit: 100,
      offset: 100,
    });
    expect(wrapper!.text()).toContain('可写');
    expect(wrapper!.text()).not.toMatch(/只读|其他平台/);
    await wrapper!.get('.entry .stub-btn').trigger('click');
    await flushPromises();
    expect(api.mutateSourceCollection).toHaveBeenCalledWith(track, {
      action: 'addToPlaylist',
      playlistId: '2',
    });
    expect(save).not.toHaveBeenCalled();
    expect(wrapper!.emitted('source-saved')?.[0]?.[2]).toBe('42');
  });

  it('separates platform and local likes and does not report failed writes as successful', async () => {
    const api = open('like');
    await flushPromises();
    expect(api.getSourceFavorite).toHaveBeenCalledWith('netease', '7');
    expect(wrapper!.text()).toContain('网易云音乐 · 取消喜欢');
    api.mutateSourceCollection.mockRejectedValueOnce(new Error('MUSIC_SOURCE_WRITE_FAILED'));
    await wrapper!.findAll('.stub-btn')[1].trigger('click');
    await flushPromises();
    expect(api.mutateSourceCollection).toHaveBeenCalledWith(track, {
      action: 'setFavorite',
      liked: false,
    });
    expect(wrapper!.find('[role="alert"]').exists()).toBe(true);
    expect(wrapper!.emitted('source-saved')).toBeUndefined();
    expect(wrapper!.emitted('close')).toBeUndefined();
    await wrapper!.findAll('.stub-btn')[0].trigger('click');
    expect(save).toHaveBeenCalledWith({ action: 'add', id: 'favorites', items: [track] });
    expect(api.mutateSourceCollection).toHaveBeenCalledTimes(1);
  });

  it('reloads the platform choices instead of writing to a changed account', async () => {
    const api = open('like');
    await flushPromises();
    api.getSourceAuthState.mockResolvedValue({ status: 'signed-in', accountId: '99' });
    api.getSourceFavorite.mockResolvedValue(false);
    await wrapper!.findAll('.stub-btn')[1].trigger('click');
    await flushPromises();
    expect(api.mutateSourceCollection).not.toHaveBeenCalled();
    expect(wrapper!.text()).toContain('网易云音乐 · 喜欢');
  });

  it('keeps local add available for a signed-out account and offers its own login', async () => {
    const api = open('add');
    api.getSourceAuthState.mockResolvedValue({ status: 'signed-out' });
    await wrapper!.get('.targets .stub-btn:last-child').trigger('click');
    await flushPromises();
    expect(wrapper!.text()).toContain('登录网易云音乐');
    await wrapper!.get('.form > .stub-btn').trigger('click');
    expect(wrapper!.emitted('login')?.[0]).toEqual(['netease']);
    expect(api.mutateSourceCollection).not.toHaveBeenCalled();
  });
});

describe('local music preferences across mounts', () => {
  it('fits an old canvas position to the finite wall after a window resize', () => {
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({ finiteWall: true, initialOffsetX: 80000, initialOffsetY: -60000 }),
      global: { stubs: uiStubs },
    });
    const position = wrapper.emitted<[{ x: number; y: number }]>('canvas-move')?.at(-1)?.[0];
    expect(Math.abs(position!.x)).toBeLessThan(window.innerWidth);
    expect(Math.abs(position!.y)).toBeLessThan(window.innerHeight);
  });

  it('migrates the old notebook and preserves explicit saves, cancels and clearing', async () => {
    const open = () =>
      mount(MusicPlaylistDialog, {
        props: { dialog: { mode: 'notes' }, collections: makeCollections(), save: vi.fn() },
        global: {
          stubs: {
            UiDialog: { template: '<div><slot /><slot name="footer" /></div>' },
            UiButton: { template: '<button><slot /></button>' },
            UiTextarea: {
              props: ['modelValue'],
              template: `<textarea :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />`,
            },
          },
        },
      });
    sessionStorage.setItem('music.notes.v1', '以前的内容');
    wrapper = open();
    expect(wrapper.get('textarea').element.value).toBe('以前的内容');
    expect(localStorage.getItem('music.notes.v1')).toBe('以前的内容');
    await wrapper.get('textarea').setValue('下一次听\n第二首');
    await wrapper.get('.actions button:last-child').trigger('click');
    wrapper.unmount();
    sessionStorage.clear();
    wrapper = open();
    expect(wrapper.get('textarea').element.value).toBe('下一次听\n第二首');
    await wrapper.get('textarea').setValue('未保存');
    await wrapper.get('.actions button:first-child').trigger('click');
    expect(localStorage.getItem('music.notes.v1')).toBe('下一次听\n第二首');
    await wrapper.get('textarea').setValue('');
    await wrapper.get('.actions button:last-child').trigger('click');
    expect(localStorage.getItem('music.notes.v1')).toBe('');
  });

  it('restores the library layout and remembers sorting separately for each playlist', async () => {
    const open = () => shallowMount(MusicPage);
    wrapper = open();
    const home = wrapper.getComponent(MusicLibraryHome);
    home.vm.$emit('update:finiteWall', true);
    home.vm.$emit('update:remoteSection', 'recommend');
    home.vm.$emit('update:searchSourceId', 'local');
    home.vm.$emit('canvas-move', { x: 88, y: -36 });
    await flushPromises();
    home.vm.$emit('open-local-quick', 'favorites');
    await flushPromises();
    home.vm.$emit('toggle-playlist-sort');
    await flushPromises();
    expect(home.props('activePlaylist')?.sortReverse).toBe(true);
    home.vm.$emit('back-from-playlist');
    home.vm.$emit('update:activeSource', 'local');
    await flushPromises();
    wrapper.unmount();
    wrapper = open();
    const restored = wrapper.getComponent(MusicLibraryHome);
    expect(restored.props()).toMatchObject({
      activeSource: 'local',
      finiteWall: true,
      remoteSection: 'recommend',
      searchSourceId: 'local',
      initialOffsetX: 88,
      initialOffsetY: -36,
    });
    restored.vm.$emit('update:activeSource', 'guyan');
    restored.vm.$emit('open-local-quick', 'recent');
    await flushPromises();
    expect(restored.props('activePlaylist')?.sortReverse).toBe(false);
    restored.vm.$emit('open-local-quick', 'favorites');
    await flushPromises();
    expect(restored.props('activePlaylist')?.sortReverse).toBe(true);
  });
});

describe('MusicPage home shortcut', () => {
  it('opens the stage on first and subsequent visits, and leaves cover navigation in the library', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/home', component: {} },
        { path: '/music', component: MusicPage },
      ],
    });
    await router.push('/music?player=fullscreen&popup=1');
    wrapper = shallowMount(MusicPage, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.find('.stage-wrap').exists()).toBe(true);
    expect(router.currentRoute.value.fullPath).toBe('/music?popup=1');
    await router.push('/home');
    await router.push('/music');
    expect(wrapper.find('.stage-wrap').exists()).toBe(false);
    await router.push('/home');
    await router.push('/music?player=fullscreen');
    await flushPromises();
    expect(wrapper.find('.stage-wrap').exists()).toBe(true);
    expect(router.currentRoute.value.fullPath).toBe('/music');
  });
});

describe('personal music in the central pillar', () => {
  const source = {
    ...baseProps().sources[0],
    capabilities: [
      'auth',
      'library',
      'recommendations',
      'recommendations.daily',
      'recommendations.daily-playlists',
      'recommendations.heart',
    ] as const,
  };
  const track = (id: string): MusicSong => ({
    ...song(id, '曲目' + id),
    ref: 'netease:' + id,
    sourceId: 'netease',
  });
  const list = { id: '123', sourceId: 'netease', kind: 'playlist' as const, title: '今天听' };

  async function open(signedIn = true) {
    const api = {
      listSources: vi
        .fn()
        .mockResolvedValue([source, { ...source, id: 'qqmusic', displayName: 'QQ音乐' }]),
      onSourcesChanged: vi.fn(() => () => {}),
      onQueueChange: vi.fn(() => () => {}),
      onPlaybackState: vi.fn(() => () => {}),
      onPlaybackError: vi.fn(() => () => {}),
      getPlaybackState: vi.fn(),
      getCollections: vi.fn().mockResolvedValue(makeCollections()),
      listLocalSongs: vi.fn().mockResolvedValue([]),
      queue: vi.fn(),
      getSourceAuthState: vi
        .fn()
        .mockResolvedValue({ status: signedIn ? 'signed-in' : 'signed-out', accountId: '7' }),
      loginSource: vi.fn().mockResolvedValue({ status: 'signed-in', accountId: '7' }),
      listSourceCollections: vi
        .fn()
        .mockImplementation(async (sourceId: string, section: string) => ({
          items: [{ ...list, sourceId, kind: section }],
          hasMore: false,
        })),
      getSourceCollectionDetail: vi
        .fn()
        .mockResolvedValue({ collection: list, items: [track('7')], hasMore: false }),
    };
    Object.assign(window, { musicApi: api });
    wrapper = shallowMount(MusicPage, {
      global: {
        stubs: {
          UiDialog: { template: '<div><slot /><slot name="footer"/></div>' },
          UiButton: { template: '<button><slot /></button>' },
        },
      },
    });
    await flushPromises();
    const home = wrapper.getComponent(MusicLibraryHome);
    home.vm.$emit('update:activeSource', 'netease');
    await flushPromises();
    return { api, home, page: wrapper };
  }

  it('shows supported shortcuts and opens a daily playlist directly from the pillar', async () => {
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({ activeSource: 'netease', finiteWall: true }),
      global: { stubs: uiStubs },
    });
    expect(wrapper.find('.personal-links').text()).toBe('音乐云盘');
    await wrapper.setProps({ sources: [source] });
    expect(wrapper.get('.personal-links').text()).toContain('心动模式');
    await wrapper.findAll('.personal-links button')[1].trigger('click');
    expect(wrapper.emitted('update:remoteSection')?.at(-1)).toEqual(['daily-playlists']);
    await wrapper.setProps({
      remoteSection: 'daily-playlists',
      remoteSectionState: { ...emptyRemoteState(), items: [list], loaded: true },
    });
    await wrapper.get('.daily-entry').trigger('click');
    expect(wrapper.emitted('open-card')?.at(-1)).toEqual([
      expect.objectContaining({
        card: expect.objectContaining({ remoteCollection: list, remoteKind: 'playlist' }),
      }),
    ]);
  });

  it('uses raw cloud offsets across empty pages, deduplicates songs and skips restricted files', async () => {
    const { api, home } = await open();
    api.getSourceCollectionDetail
      .mockResolvedValueOnce({ collection: list, items: [], hasMore: true, nextOffset: 10 })
      .mockResolvedValueOnce({
        collection: list,
        items: [track('1')],
        hasMore: true,
        nextOffset: 20,
      })
      .mockResolvedValueOnce({
        collection: list,
        items: [track('1'), { ...track('2'), availability: 'unavailable' }],
        hasMore: false,
      });
    home.vm.$emit('open-remote-quick', 'cloud');
    await flushPromises();
    expect(api.getSourceCollectionDetail.mock.calls.map((call) => call[3].offset)).toEqual([
      0, 10, 20,
    ]);
    const detail = home.props('activePlaylist')!;
    expect(detail.openListByDefault).toBe(true);
    expect(detail.list.items).toHaveLength(2);
    home.vm.$emit('playlist-play-all', detail.list.items);
    expect(api.queue).toHaveBeenCalledWith({ action: 'replace', items: [track('1')], index: 0 });
  });

  it('uses an embedded cloud page once, then resumes at the raw platform offset', async () => {
    const { api, home } = await open();
    api.listSourceCollections.mockResolvedValueOnce({
      items: [{ ...list, kind: 'cloud', items: [track('6')], itemsNextOffset: 3 }],
      hasMore: false,
    });
    home.vm.$emit('open-remote-quick', 'cloud');
    await flushPromises();
    expect(api.getSourceCollectionDetail).toHaveBeenCalledTimes(1);
    expect(api.getSourceCollectionDetail).toHaveBeenCalledWith(
      'netease',
      '123',
      'cloud',
      expect.objectContaining({ offset: 3 })
    );
    expect(home.props('activePlaylist')?.list.items.map((row: MusicSong) => row.ref)).toEqual([
      'netease:6',
      'netease:7',
    ]);
  });

  it('resumes daily tracks after login without starting playback', async () => {
    const { api, home, page } = await open(false);
    home.vm.$emit('open-remote-quick', 'daily');
    await flushPromises();
    expect(api.getSourceCollectionDetail).not.toHaveBeenCalled();
    await page.get('.music-auth__actions button:last-child').trigger('click');
    await flushPromises();
    expect(home.props('activePlaylist')?.quickSection).toBe('daily');
    expect(home.props('activePlaylist')?.list.items).toHaveLength(1);
    expect(api.queue).not.toHaveBeenCalled();
  });

  it('starts platform heart tracks and discards late batches after a source change', async () => {
    const { api, home } = await open();
    home.vm.$emit('open-remote-quick', 'heart');
    await flushPromises();
    expect(api.queue).toHaveBeenCalledWith({
      action: 'replace',
      items: [track('7')],
      index: 0,
      heart: { sourceId: 'netease', collectionId: '123' },
    });
    const delayed = Promise.withResolvers<unknown>();
    api.getSourceCollectionDetail.mockReturnValueOnce(delayed.promise);
    home.vm.$emit('refresh');
    await flushPromises();
    home.vm.$emit('update:activeSource', 'qqmusic');
    await flushPromises();
    delayed.resolve({ collection: list, items: [track('9')] });
    await flushPromises();
    expect(home.props('activePlaylist')).toBeNull();
    expect(api.queue).toHaveBeenCalledTimes(1);
  });
});

describe('MusicPage remote sources', () => {
  async function openQrLogin(lifetime = 180_000) {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const initial = {
      status: 'checking',
      sessionId: 'first',
      qrImage: 'data:image/png;base64,AAAA',
      qrUrl: 'https://example.test/qr/first',
      expiresAt: Date.now() + lifetime,
      pollAfterMs: 2000,
    };
    const loginSource = vi.fn().mockResolvedValueOnce(initial);
    const getSourceAuthState = vi.fn().mockResolvedValue({ status: 'signed-out' });
    Object.assign(window, {
      musicApi: {
        listSources: vi.fn().mockResolvedValue(baseProps().sources),
        getSourceAuthState,
        loginSource,
        onSourcesChanged: vi.fn(() => () => {}),
        onQueueChange: vi.fn(() => () => {}),
        onPlaybackState: vi.fn(() => () => {}),
        onPlaybackError: vi.fn(() => () => {}),
        getPlaybackState: vi.fn(),
        getCollections: vi.fn().mockResolvedValue(makeCollections()),
        listLocalSongs: vi.fn().mockResolvedValue([]),
      },
    });
    wrapper = shallowMount(MusicPage, {
      global: {
        stubs: {
          UiDialog: { template: '<div><slot /><slot name="footer" /></div>' },
          UiButton: { template: '<button><slot /></button>' },
        },
      },
    });
    await flushPromises();
    wrapper.getComponent(MusicLibraryHome).vm.$emit('auth');
    await flushPromises();
    await wrapper.get('.music-auth__actions button:last-child').trigger('click');
    await flushPromises();
    return { page: wrapper, initial, loginSource, getSourceAuthState };
  }

  it('keeps the QR image and link through status-only polls and transient errors until confirmed', async () => {
    const { page, initial, loginSource, getSourceAuthState } = await openQrLogin();
    loginSource
      .mockResolvedValueOnce({ status: 'checking', sessionId: 'first', pollAfterMs: 2000 })
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ status: 'checking', sessionId: 'first', message: '请在手机上确认' })
      .mockResolvedValueOnce({ status: 'signed-in' });
    getSourceAuthState.mockResolvedValue({ status: 'signed-in', accountId: '42' });
    const image = page.get('.music-auth__qr').element;
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(2000);
      expect(loginSource).toHaveBeenLastCalledWith('netease', 'qr:poll:first');
      expect(page.get('.music-auth__qr').element).toBe(image);
      expect(page.get('.music-auth__qr').attributes('src')).toBe(initial.qrImage);
      expect(page.get('.music-auth a').attributes('href')).toBe(initial.qrUrl);
    }
    expect(page.get('.music-auth').text()).toContain('请在手机上确认');
    await vi.advanceTimersByTimeAsync(2000);
    expect(page.find('.music-auth').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(6000);
    expect(loginSource).toHaveBeenCalledTimes(5);
  });

  it('honors the original deadline, allows a new QR code and discards late replies after close', async () => {
    const { page, initial, loginSource } = await openQrLogin(3100);
    loginSource.mockResolvedValueOnce({ status: 'checking', sessionId: 'first' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(page.find('.music-auth__qr').exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(1100);
    expect(page.find('.music-auth__qr').exists()).toBe(false);
    expect(page.get('.music-auth').text()).toContain('已过期');
    expect(loginSource).toHaveBeenCalledTimes(2);
    const poll = Promise.withResolvers<unknown>();
    loginSource
      .mockResolvedValueOnce({
        ...initial,
        qrImage: 'data:image/png;base64,BBBB',
        sessionId: 'second',
        qrUrl: undefined,
        expiresAt: Date.now() + 120000,
      })
      .mockReturnValueOnce(poll.promise);
    await page.get('.music-auth__actions button:last-child').trigger('click');
    await flushPromises();
    expect(page.get('.music-auth__qr').attributes('src')).toBe('data:image/png;base64,BBBB');
    expect(page.find('.music-auth a').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(loginSource).toHaveBeenLastCalledWith('netease', 'qr:poll:second');
    await page.get('.music-auth__actions button:first-child').trigger('click');
    poll.resolve({ status: 'checking', sessionId: 'second' });
    await vi.advanceTimersByTimeAsync(6000);
    expect(loginSource).toHaveBeenCalledTimes(4);
    expect(page.find('.music-auth').exists()).toBe(false);
  });

  it('does not carry QR data into another session or a provider expiry response', async () => {
    const { page, loginSource } = await openQrLogin();
    loginSource
      .mockResolvedValueOnce({ status: 'checking', sessionId: 'different' })
      .mockResolvedValueOnce({ status: 'error', message: '二维码已过期' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(page.find('.music-auth__qr').exists()).toBe(false);
    expect(page.find('.music-auth a').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(page.get('.music-auth').text()).toContain('二维码已过期');
    await vi.advanceTimersByTimeAsync(4000);
    expect(loginSource).toHaveBeenCalledTimes(3);
  });

  it('keeps account and collection requests scoped to the selected source when switching', async () => {
    const qq = {
      ...baseProps().sources[0],
      id: 'qqmusic',
      displayName: 'QQ音乐',
      shortName: 'QQ音乐',
    };
    let resolveNetease!: (state: { status: string; nickname: string }) => void;
    const neteaseState = new Promise<{ status: string; nickname: string }>((resolve) => {
      resolveNetease = resolve;
    });
    const api = {
      listSources: vi.fn().mockResolvedValue([...baseProps().sources, qq]),
      loginSource: vi.fn().mockResolvedValue({ status: 'checking', sessionId: 'qq-session' }),
      onSourcesChanged: vi.fn((_callback: () => void) => () => {}),
      onQueueChange: vi.fn(() => () => {}),
      onPlaybackState: vi.fn(() => () => {}),
      onPlaybackError: vi.fn(() => () => {}),
      getPlaybackState: vi.fn(),
      getCollections: vi.fn().mockResolvedValue(makeCollections()),
      listLocalSongs: vi.fn().mockResolvedValue([]),
      getSourceAuthState: vi.fn((id: string) =>
        id === 'netease'
          ? neteaseState
          : Promise.resolve({ status: 'signed-in', nickname: 'QQ账号' })
      ),
      listSourceCollections: vi.fn((sourceId: string, kind: string) =>
        Promise.resolve({ items: [{ sourceId, kind, id: 'history-42', title: '播放记录' }] })
      ),
      getSourceCollectionDetail: vi.fn().mockResolvedValue({
        collection: { id: 'history-42', title: '播放记录' },
        items: [],
      }),
    };
    Object.assign(window, { musicApi: api });
    wrapper = shallowMount(MusicPage, {
      global: {
        stubs: {
          UiDialog: { template: '<div><slot /><slot name="footer" /></div>' },
          UiButton: { template: '<button><slot /></button>' },
        },
      },
    });
    await flushPromises();
    const home = wrapper.getComponent(MusicLibraryHome);
    home.vm.$emit('update:activeSource', 'qqmusic');
    await flushPromises();
    resolveNetease({ status: 'signed-in', nickname: '旧账号' });
    await flushPromises();
    expect(home.props('authState')?.nickname).toBe('QQ账号');
    expect(home.props('searchSourceId')).toBe('qqmusic');
    home.vm.$emit('open-remote-quick', 'recent');
    await flushPromises();
    expect(api.getSourceCollectionDetail).toHaveBeenCalledWith(
      'qqmusic',
      'history-42',
      'recent',
      expect.anything()
    );
    api.listSources.mockResolvedValue([qq]);
    api.onSourcesChanged.mock.calls[0][0]();
    await flushPromises();
    expect(home.props('searchSourceId')).toBe('qqmusic');
    home.vm.$emit('update:searchSourceId', 'local');
    await flushPromises();
    api.onSourcesChanged.mock.calls[0][0]();
    await flushPromises();
    expect(home.props('searchSourceId')).toBe('local');

    api.getSourceAuthState.mockResolvedValue({ status: 'signed-out', nickname: '' });
    home.vm.$emit('auth');
    await flushPromises();
    await wrapper.get('.music-auth__actions button:last-child').trigger('click');
    await flushPromises();
    expect(api.loginSource).toHaveBeenCalledWith('qqmusic', 'qr');
    expect(wrapper.get('.music-auth').text()).toContain('请使用QQ音乐 App 扫码');
  });
});

describe('MusicLibraryHome unified acrylic canvas and 180-degree flips', () => {
  it('mounts dual-sided 180-degree pillar flipper on mode switch and returns to flat acrylic state', async () => {
    vi.useFakeTimers();
    wrapper = mount(MusicLibraryHome, {
      props: baseProps(),
      global: { stubs: uiStubs },
    });

    expect(wrapper.find('.pillar-flipper').exists()).toBe(false);

    await wrapper.setProps({ pillarMode: 'search' });
    expect(wrapper.find('.pillar-flipper').exists()).toBe(true);
    expect(wrapper.find('.pillar-face--front').exists()).toBe(true);
    expect(wrapper.find('.pillar-face--back').exists()).toBe(true);

    vi.advanceTimersByTime(560);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.pillar-flipper').exists()).toBe(true);

    vi.advanceTimersByTime(160);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.pillar-flipper').exists()).toBe(false);
  });

  it('flips clicked playlist card fastest (0ms delay) compared to sibling cards without loading overlay', async () => {
    vi.useFakeTimers();
    wrapper = mount(MusicLibraryHome, {
      props: baseProps(),
      global: { stubs: uiStubs },
    });

    const cards = wrapper.findAll('.bento-card');
    expect(cards.length).toBeGreaterThan(2);
    await cards[0].trigger('click');

    expect(wrapper.emitted('open-card')).toHaveLength(1);
    expect(wrapper.find('.flip-loader-overlay').exists()).toBe(false);

    // Simulate the parent switching to the opened playlist view so pendingTransition executes.
    const playlist = makeCollections().playlists[0];
    await wrapper.setProps({
      pillarMode: 'playlist',
      activePlaylist: {
        list: playlist,
        editable: true,
        isRemote: false,
        loading: false,
        error: '',
        needsAuth: false,
        filter: '',
        sortReverse: false,
        activeLyric: '',
      },
    });
    await wrapper.vm.$nextTick();

    const flippers = wrapper.findAll('.bento-flipper');
    expect(flippers.length).toBeGreaterThan(1);
    const delays = flippers.map((f) => f.attributes('style') ?? '');
    expect(delays.some((s) => s.includes('transition-delay: 0ms') && s.includes('440ms'))).toBe(
      true
    );
    expect(delays.some((s) => s.includes('700ms'))).toBe(true);
  });

  it('enlarges song card on click without auto-playing, then enters upright lyric poster hiding pillar', async () => {
    const getLyrics = vi.fn(async () => ({
      lines: [
        { startTime: 0, fullText: 'First lyric line' },
        { startTime: 10, fullText: 'Second lyric line', translation: '第二句歌词' },
      ],
    }));
    Object.assign(window, { musicApi: { getLyrics } });

    const remoteTrack: MusicSong = {
      ref: 'netease:1001',
      sourceId: 'netease',
      sourceSongId: '1001',
      title: '愛言葉',
      artists: [{ name: 'DECO*27' }],
      durationMs: 264_000,
      availability: 'playable',
    };
    const remotePlaylist: MusicPlaylist = {
      id: 'pl-remote',
      name: '精选',
      description: '',
      tags: [],
      items: [
        remoteTrack,
        { ...remoteTrack, ref: 'netease:1002', sourceSongId: '1002', title: '流光记' },
      ],
    };

    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'playlist',
        activePlaylist: {
          list: remotePlaylist,
          editable: false,
          isRemote: true,
          loading: false,
          error: '',
          needsAuth: false,
          filter: '',
          sortReverse: false,
          activeLyric: '',
        },
      }),
      global: { stubs: uiStubs },
    });

    await wrapper.findAll('.bento-card')[0].trigger('click');
    await flushPromises();

    expect(wrapper.emitted('play-card')).toBeUndefined();
    expect(wrapper.emitted('play-song')).toBeUndefined();
    expect(wrapper.find('.focus-preview-anchor').exists()).toBe(false);
    expect(wrapper.find('.lyric-wall-scrim').exists()).toBe(false);
    expect(wrapper.find('.bento-slot--focused').exists()).toBe(true);
    expect(wrapper.find('.bento-slot--focused .song-focus-card--preview').exists()).toBe(true);
    expect(wrapper.find('.focus-flipper').classes()).not.toContain('focus-flipper--lyric');
    expect(wrapper.find('.canvas-stage').classes()).toContain('canvas-stage--tilted');
    expect(wrapper.find('.pillar-track').classes()).not.toContain('pillar-track--hidden');

    await wrapper.find('.focus-play-btn').trigger('click');
    expect(wrapper.emitted('play-card')).toHaveLength(1);

    await wrapper.find('.focus-expand-btn').trigger('click');
    await flushPromises();

    expect(wrapper.find('.pillar-track').classes()).toContain('pillar-track--hidden');
    expect(wrapper.find('.canvas-stage').classes()).not.toContain('canvas-stage--tilted');
    expect(wrapper.find('.lyric-back-btn').exists()).toBe(true);
    expect(wrapper.find('.bento-slot--focused .song-focus-card--lyric').exists()).toBe(true);
    expect(wrapper.find('.focus-flipper').classes()).toContain('focus-flipper--lyric');
    expect(wrapper.findAll('.lyric-line')).toHaveLength(2);
    expect(wrapper.text()).toContain('First lyric line');
    expect(wrapper.text()).toContain('Second lyric line');
    expect(wrapper.emitted('lyric-focus-change')).toEqual([[true]]);

    await wrapper.find('.lyric-back-btn').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.pillar-track').classes()).not.toContain('pillar-track--hidden');
    expect(wrapper.find('.canvas-stage').classes()).toContain('canvas-stage--tilted');
    expect(wrapper.find('.bento-slot--focused').exists()).toBe(true);
    expect(wrapper.find('.focus-flipper').classes()).not.toContain('focus-flipper--lyric');
    expect(wrapper.emitted('lyric-focus-change')).toEqual([[true], [false]]);

    await wrapper.find('.focus-close-btn').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.bento-slot--focused').exists()).toBe(false);
    expect(wrapper.find('.song-focus-card').exists()).toBe(false);
  });

  it('keeps enlargement flat without shadow/back-face/lyrics until settled, then mounts 3D flip on demand', async () => {
    vi.useFakeTimers();
    const getLyrics = vi.fn(async () => ({
      lines: [{ startTime: 0, fullText: 'Deferred lyric line' }],
    }));
    Object.assign(window, { musicApi: { getLyrics } });

    const track: MusicSong = {
      ref: 'netease:5001',
      sourceId: 'netease',
      sourceSongId: '5001',
      title: '顺滑放大',
      artists: [{ name: '测试歌手' }],
      durationMs: 210_000,
      availability: 'playable',
    };
    const playlist: MusicPlaylist = {
      id: 'pl-smooth-focus',
      name: '顺滑',
      description: '',
      tags: [],
      items: [track],
    };

    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'playlist',
        activePlaylist: {
          list: playlist,
          editable: false,
          isRemote: true,
          loading: false,
          error: '',
          needsAuth: false,
          filter: '',
          sortReverse: false,
          activeLyric: '',
        },
      }),
      global: { stubs: uiStubs },
    });

    await wrapper.vm.$nextTick();

    await wrapper.find('.bento-card').trigger('click');
    await flushPromises();

    const focusCard = wrapper.find('.song-focus-card');
    expect(focusCard.classes()).toContain('song-focus-card--enlarging');
    expect(focusCard.classes()).not.toContain('song-focus-card--3d');
    expect(wrapper.find('.focus-flipper').classes()).not.toContain('focus-flipper--3d');
    expect(wrapper.find('.focus-face--front').exists()).toBe(true);
    expect(wrapper.find('.focus-face--back').exists()).toBe(false);
    expect(wrapper.find('.focus-elevation').exists()).toBe(false);
    expect(getLyrics).toHaveBeenCalledTimes(0);

    vi.advanceTimersByTime(500);
    await flushPromises();

    expect(wrapper.find('.song-focus-card').classes()).not.toContain('song-focus-card--enlarging');
    expect(wrapper.find('.focus-elevation').exists()).toBe(true);
    expect(getLyrics).toHaveBeenCalledTimes(1);

    await wrapper.find('.focus-expand-btn').trigger('click');
    await flushPromises();

    expect(wrapper.find('.song-focus-card').classes()).toContain('song-focus-card--3d');
    expect(wrapper.find('.focus-flipper').classes()).toContain('focus-flipper--3d');
    expect(wrapper.find('.focus-face--front').exists()).toBe(true);
    expect(wrapper.find('.focus-face--back').exists()).toBe(true);

    vi.advanceTimersByTime(40);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.focus-flipper').attributes('style')).toContain('rotateY(180deg)');

    vi.advanceTimersByTime(620);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.song-focus-card').classes()).not.toContain('song-focus-card--3d');
    expect(wrapper.find('.focus-flipper').classes()).not.toContain('focus-flipper--3d');
    expect(wrapper.find('.focus-face--front').exists()).toBe(false);
    expect(wrapper.find('.focus-face--back').exists()).toBe(true);
  });

  it('drives enlargement with GPU WAAPI FLIP (with clipPath for rectangular cards) and skips duplicate cache bumps', async () => {
    const src = 'https://p1.music.126.net/cache-check.jpg?param=420y420';
    const v0 = artworkCacheVersion.value;
    rememberLoadedArtwork(src);
    expect(artworkCacheVersion.value).toBe(v0 + 1);
    rememberLoadedArtwork(src);
    expect(artworkCacheVersion.value).toBe(v0 + 1);

    const OriginalAnimate = Element.prototype.animate;
    const calls: Array<{
      keyframes: Keyframe[];
      options: KeyframeAnimationOptions | number | undefined;
      anim: {
        cancel: ReturnType<typeof vi.fn>;
        onfinish: (() => void) | null;
        oncancel: (() => void) | null;
      };
    }> = [];

    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: KeyframeAnimationOptions | number
    ) {
      const anim = {
        cancel: vi.fn(),
        onfinish: null as (() => void) | null,
        oncancel: null as (() => void) | null,
      };
      calls.push({
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options,
        anim,
      });
      return anim as unknown as Animation;
    };

    try {
      const playlist = makeCollections().playlists[0];
      wrapper = mount(MusicLibraryHome, {
        props: baseProps({
          pillarMode: 'playlist',
          activePlaylist: {
            list: playlist,
            editable: true,
            isRemote: false,
            loading: false,
            error: '',
            needsAuth: false,
            filter: '',
            sortReverse: false,
            activeLyric: '',
          },
        }),
        global: { stubs: uiStubs },
      });

      await wrapper.vm.$nextTick();

      const squareSlot = wrapper.findAll('.bento-slot').find((node) => {
        const el = node.element as HTMLElement;
        return Math.abs(parseFloat(el.style.width) - parseFloat(el.style.height)) < 1;
      });
      expect(squareSlot).toBeDefined();
      await squareSlot!.find('.bento-card').trigger('click');
      await flushPromises();

      expect(calls).toHaveLength(1);
      expect(wrapper.find('.bento-slot--focused').classes()).toContain(
        'bento-slot--enlarging-flip'
      );
      expect(calls[0].options).toEqual({
        duration: 460,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      });
      expect(String(calls[0].keyframes[0].transform)).toContain('scale(');
      expect(String(calls[0].keyframes[1].transform)).toContain('scale(1)');

      calls[0].anim.onfinish?.();
      await wrapper.vm.$nextTick();
      expect(wrapper.find('.bento-slot--focused').classes()).not.toContain(
        'bento-slot--enlarging-flip'
      );

      const rectSlot = wrapper.findAll('.bento-slot').find((node) => {
        const el = node.element as HTMLElement;
        return (
          !node.classes().includes('bento-slot--focused') &&
          Math.abs(parseFloat(el.style.width) - parseFloat(el.style.height)) > 40
        );
      });
      expect(rectSlot).toBeDefined();
      await rectSlot!.find('.bento-card').trigger('click');
      await flushPromises();

      expect(calls).toHaveLength(2);
      expect(String(calls[1].keyframes[0].clipPath)).toContain('inset(');
      expect(calls[1].keyframes[1].clipPath).toBe('inset(0px 0px)');
    } finally {
      Element.prototype.animate = OriginalAnimate;
    }
  });

  it('keeps lyric poster mode active when switching directly to another song card', async () => {
    const getLyrics = vi.fn(async (target: MusicSong) => ({
      lines: [
        {
          startTime: 0,
          fullText: target.sourceSongId === '3002' ? 'Second song lyric' : 'First song lyric',
        },
      ],
    }));
    Object.assign(window, { musicApi: { getLyrics } });

    const remoteTrack1: MusicSong = {
      ref: 'netease:3001',
      sourceId: 'netease',
      sourceSongId: '3001',
      title: '愛言葉',
      artists: [{ name: 'DECO*27' }],
      durationMs: 264_000,
      availability: 'playable',
    };
    const remoteTrack2: MusicSong = {
      ...remoteTrack1,
      ref: 'netease:3002',
      sourceSongId: '3002',
      title: '流光记',
    };
    const remotePlaylist: MusicPlaylist = {
      id: 'pl-remote-switch',
      name: '精选',
      description: '',
      tags: [],
      items: [remoteTrack1, remoteTrack2],
    };

    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'playlist',
        activePlaylist: {
          list: remotePlaylist,
          editable: false,
          isRemote: true,
          loading: false,
          error: '',
          needsAuth: false,
          filter: '',
          sortReverse: false,
          activeLyric: '',
        },
      }),
      global: { stubs: uiStubs },
    });

    await wrapper.vm.$nextTick();

    const firstCard = wrapper.findAll('.bento-card').find((node) => node.text().includes('愛言葉'));
    expect(firstCard).toBeDefined();
    await firstCard!.trigger('click');
    await flushPromises();

    const firstFocusedEl = wrapper.find('.bento-slot--focused').element;
    await wrapper.find('.focus-expand-btn').trigger('click');
    await flushPromises();

    expect(wrapper.find('.pillar-track').classes()).toContain('pillar-track--hidden');
    expect(wrapper.find('.canvas-stage').classes()).not.toContain('canvas-stage--tilted');
    expect(wrapper.find('.lyric-back-btn').exists()).toBe(true);
    expect(wrapper.find('.bento-slot--focused .song-focus-card--lyric').text()).toContain(
      'First song lyric'
    );
    expect(wrapper.emitted('lyric-focus-change')).toEqual([[true]]);

    const secondCard = wrapper
      .findAll('.bento-card')
      .find((node) => node.text().includes('流光记'));
    expect(secondCard).toBeDefined();
    await secondCard!.trigger('click');
    await flushPromises();

    const secondFocused = wrapper.find('.bento-slot--focused');
    expect(secondFocused.element).not.toBe(firstFocusedEl);
    expect(wrapper.find('.pillar-track').classes()).toContain('pillar-track--hidden');
    expect(wrapper.find('.canvas-stage').classes()).not.toContain('canvas-stage--tilted');
    expect(wrapper.find('.lyric-back-btn').exists()).toBe(true);
    expect(secondFocused.find('.song-focus-card--lyric').exists()).toBe(true);
    expect(secondFocused.find('.focus-flipper').classes()).toContain('focus-flipper--lyric');
    expect(secondFocused.text()).toContain('流光记');
    expect(secondFocused.text()).toContain('Second song lyric');
    expect(getLyrics).toHaveBeenCalledTimes(2);
    expect(wrapper.emitted('lyric-focus-change')).toEqual([[true]]);

    await wrapper.find('.lyric-back-btn').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.pillar-track').classes()).not.toContain('pillar-track--hidden');
    expect(wrapper.find('.canvas-stage').classes()).toContain('canvas-stage--tilted');
    expect(wrapper.find('.bento-slot--focused .song-focus-card--preview').text()).toContain(
      '流光记'
    );
    expect(wrapper.emitted('lyric-focus-change')).toEqual([[true], [false]]);
  });

  it.each([false, true])(
    'moves the expanded playlist poster to the next queue item (finite wall: %s)',
    async (finiteWall) => {
      const items = ['first', 'next', 'other'].map((id) => ({
        ...song(id, 'Track ' + id),
        ref: 'playlist-test:' + id,
        sourceId: 'playlist-test',
      }));
      const getLyrics = vi.fn(async (track: MusicSong) => ({
        lines: [{ startTime: 0, fullText: 'Line ' + track.sourceSongId }],
      }));
      Object.assign(window, { musicApi: { getLyrics } });
      const queue = { ...baseProps().queue, items, currentIndex: 0 };
      wrapper = mount(MusicLibraryHome, {
        props: baseProps({
          pillarMode: 'playlist',
          activePlaylist: {
            list: { ...makeCollections().playlists[0], items },
            filter: '',
            sortReverse: true,
          },
          finiteWall,
          currentSong: items[0],
          playing: true,
          queue,
        }),
        global: { stubs: uiStubs },
      });
      // The user opened another poster while this playlist kept playing.
      await wrapper.get('[aria-label="打开 Track other"]').trigger('click');
      await wrapper.get('.focus-expand-btn').trigger('click');
      await flushPromises();
      const oldSlot = wrapper.get('.bento-slot--focused').element;
      expect(wrapper.get('.lyric-title').text()).toBe('Track other');

      // Natural end publishes the new queue before its first playing sample.
      await wrapper.setProps({
        currentSong: items[1],
        queue: { ...queue, currentIndex: 1, version: 1 },
        playing: false,
      });
      await flushPromises();
      expect(wrapper.get('.bento-slot--focused').element).not.toBe(oldSlot);
      expect(wrapper.get('.lyric-title').text()).toBe('Track next');
      expect(wrapper.get('.song-focus-card--lyric').text()).toContain('Line next');
      expect(wrapper.emitted('focus-song-change')?.at(-1)).toEqual([items[1]]);
      expect(wrapper.emitted('lyric-focus-change')).toEqual([[true]]);
      expect(wrapper.emitted('play-card')).toBeUndefined();
      await wrapper.get('.lyric-back-btn').trigger('click');
      await wrapper.setProps({ currentSong: items[2], queue: { ...queue, currentIndex: 2 } });
      expect(wrapper.get('.song-focus-card--preview').text()).toContain('Track next');
    }
  );

  it('centers the next playlist poster even when its card starts outside the finite viewport', async () => {
    vi.useFakeTimers();
    const items = Array.from({ length: 90 }, (_, index) => song(String(index), 'Track ' + index));
    const queue = { ...baseProps().queue, items, currentIndex: 0, loopMode: 'shuffle' };
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'playlist',
        activePlaylist: { list: { ...makeCollections().playlists[0], items }, filter: '' },
        finiteWall: true,
        currentSong: items[0],
        playing: true,
        queue,
      }),
      global: { stubs: uiStubs },
    });
    await wrapper.get('[aria-label="打开 Track 0"]').trigger('click');
    await wrapper.get('.focus-expand-btn').trigger('click');
    await wrapper.setProps({ currentSong: items[89], queue: { ...queue, currentIndex: 89 } });
    await vi.advanceTimersByTimeAsync(1500);
    expect(wrapper.get('.lyric-title').text()).toBe('Track 89');
    const slot = wrapper.get<HTMLElement>('.bento-slot--focused').element.style;
    const [x, y] = slot.transform.match(/-?[\d.]+(?=px)/g)!.map(Number);
    const offset = wrapper.emitted<[{ x: number; y: number }]>('canvas-move')!.at(-1)![0];
    expect(Math.abs(x + parseFloat(slot.width) / 2 + offset.x)).toBeLessThan(1);
    expect(Math.abs(y + parseFloat(slot.height) / 2 + offset.y)).toBeLessThan(1);
  });

  it('follows the playing song in the lyric poster without moving an unrelated preview', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => ({
      ...song(id, 'Track ' + id),
      sourceId: 'demo',
      ref: 'demo:' + id,
    }));
    const getLyrics = vi.fn(async (track: MusicSong) => ({
      lines: [{ startTime: 0, fullText: 'Line ' + track.sourceSongId }],
    }));
    Object.assign(window, { musicApi: { getLyrics } });
    const queue = { ...baseProps().queue, items: [a, b, c], currentIndex: 0 };
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'search',
        searchResults: [a, b],
        currentSong: a,
        playing: true,
        queue,
      }),
      global: { stubs: uiStubs },
    });
    await wrapper.get('[aria-label="打开 Track a"]').trigger('click');
    await wrapper.get('.focus-expand-btn').trigger('click');
    await flushPromises();
    const poster = () => wrapper!.get('.song-focus-card--lyric');
    expect(poster().text()).toContain('Line a');
    // The next queue item is announced before its first playing sample.
    await wrapper.setProps({
      currentSong: b,
      playing: false,
      queue: { ...queue, currentIndex: 1 },
    });
    await wrapper.setProps({ playing: true });
    await flushPromises();
    expect(poster().text()).toContain('Line b');
    expect(poster().text()).not.toContain('Line a');
    expect(poster().get('.lyric-title').text()).toBe('Track b');
    expect(wrapper.emitted('lyric-focus-change')).toEqual([[true]]);
    // A queued track may be outside the currently filtered wall.
    await wrapper.setProps({ currentSong: c, queue: { ...queue, currentIndex: 2 } });
    await flushPromises();
    expect(poster().text()).toContain('Line c');
    await poster().get('[aria-label="喜欢"]').trigger('click');
    expect(wrapper.emitted('toggle-like')?.at(-1)).toEqual([c]);
    expect(wrapper.emitted('play-card')).toBeUndefined();
    expect(wrapper.emitted('play-song')).toBeUndefined();
    await wrapper.get('.lyric-back-btn').trigger('click');
    await wrapper.setProps({ currentSong: a, queue });
    expect(wrapper.get('.song-focus-card--preview').text()).toContain('Track b');
    expect(getLyrics).toHaveBeenCalledTimes(3);
  });

  it('locates currentSong while preserving lyric poster mode and returns false when absent', async () => {
    const getLyrics = vi.fn(async (target: MusicSong) => ({
      lines: [
        {
          startTime: 0,
          fullText: target.sourceSongId === '4002' ? 'Target track lyric' : 'Other track lyric',
        },
      ],
    }));
    Object.assign(window, { musicApi: { getLyrics } });

    const trackA: MusicSong = {
      ref: 'netease:4001',
      sourceId: 'netease',
      sourceSongId: '4001',
      title: '轨道甲',
      artists: [{ name: '歌手A' }],
      durationMs: 200_000,
      availability: 'playable',
    };
    const trackB: MusicSong = {
      ...trackA,
      ref: 'netease:4002',
      sourceSongId: '4002',
      title: '轨道乙',
    };
    const playlist: MusicPlaylist = {
      id: 'pl-locate',
      name: '定位测试',
      description: '',
      tags: [],
      items: [trackA, trackB],
    };

    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'playlist',
        currentSong: trackB,
        activePlaylist: {
          list: playlist,
          editable: false,
          isRemote: true,
          loading: false,
          error: '',
          needsAuth: false,
          filter: '',
          sortReverse: false,
          activeLyric: '',
        },
      }),
      global: { stubs: uiStubs },
    });

    await wrapper.vm.$nextTick();

    const cardA = wrapper.findAll('.bento-card').find((node) => node.text().includes('轨道甲'));
    expect(cardA).toBeDefined();
    await cardA!.trigger('click');
    await flushPromises();
    await wrapper.find('.focus-expand-btn').trigger('click');
    await flushPromises();

    const exposed = wrapper.vm as unknown as { locateCurrentSong: () => boolean };
    expect(exposed.locateCurrentSong()).toBe(true);
    await flushPromises();

    const focused = wrapper.find('.bento-slot--focused');
    expect(wrapper.find('.pillar-track').classes()).toContain('pillar-track--hidden');
    expect(wrapper.find('.canvas-stage').classes()).not.toContain('canvas-stage--tilted');
    expect(focused.find('.song-focus-card--lyric').exists()).toBe(true);
    expect(focused.text()).toContain('轨道乙');
    expect(focused.text()).toContain('Target track lyric');

    await wrapper.setProps({ pillarMode: 'library', activeSource: 'guyan' });
    await wrapper.vm.$nextTick();
    expect(exposed.locateCurrentSong()).toBe(false);
  });

  it('allows dragging across non-button focused card areas and blank canvas without closing Stage A', async () => {
    const dispatchPointer = (
      el: Element,
      type: string,
      coords: { clientX: number; clientY: number }
    ) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: coords.clientX,
        clientY: coords.clientY,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      el.dispatchEvent(event);
    };

    const playlist = makeCollections().playlists[0];
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'playlist',
        activePlaylist: {
          list: playlist,
          editable: true,
          isRemote: false,
          loading: false,
          error: '',
          needsAuth: false,
          filter: '',
          sortReverse: false,
          activeLyric: '',
        },
      }),
      global: { stubs: uiStubs },
    });

    await wrapper.findAll('.bento-card')[0].trigger('click');
    await flushPromises();
    expect(wrapper.find('.bento-slot--focused').exists()).toBe(true);

    const canvas = wrapper.find('.library-canvas');
    Object.assign(canvas.element, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: vi.fn(() => false),
      releasePointerCapture: vi.fn(),
    });
    const titleEl = wrapper.find('.focus-preview-title').element;
    dispatchPointer(titleEl, 'pointerdown', { clientX: 200, clientY: 200 });
    dispatchPointer(titleEl, 'pointermove', { clientX: 240, clientY: 225 });
    await wrapper.vm.$nextTick();

    expect(canvas.classes()).toContain('is-dragging');
    dispatchPointer(titleEl, 'pointerup', { clientX: 240, clientY: 225 });
    titleEl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await wrapper.vm.$nextTick();

    expect(canvas.classes()).not.toContain('is-dragging');
    expect(wrapper.find('.bento-slot--focused').exists()).toBe(true);
    expect(wrapper.find('.song-focus-card--preview').exists()).toBe(true);

    // Dragging blank canvas/gap also keeps Stage A open.
    dispatchPointer(canvas.element, 'pointerdown', { clientX: 100, clientY: 100 });
    dispatchPointer(canvas.element, 'pointermove', { clientX: 145, clientY: 130 });
    await wrapper.vm.$nextTick();

    expect(canvas.classes()).toContain('is-dragging');
    dispatchPointer(canvas.element, 'pointerup', { clientX: 145, clientY: 130 });
    canvas.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.bento-slot--focused').exists()).toBe(true);

    // Button areas keep data-no-drag so pressing play never starts canvas dragging.
    const playBtn = wrapper.find('.focus-play-btn').element;
    dispatchPointer(playBtn, 'pointerdown', { clientX: 200, clientY: 200 });
    dispatchPointer(canvas.element, 'pointermove', { clientX: 240, clientY: 225 });
    await wrapper.vm.$nextTick();
    expect(canvas.classes()).not.toContain('is-dragging');
    dispatchPointer(playBtn, 'pointerup', { clientX: 240, clientY: 225 });
    await wrapper.find('.focus-play-btn').trigger('click');
    expect(wrapper.emitted('play-card')).toHaveLength(1);
  });

  it('keeps the same DOM node and toggles shrinking state for smooth enlarge and shrink transitions', async () => {
    vi.useFakeTimers();
    const playlist = makeCollections().playlists[0];
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'playlist',
        activePlaylist: {
          list: playlist,
          editable: true,
          isRemote: false,
          loading: false,
          error: '',
          needsAuth: false,
          filter: '',
          sortReverse: false,
          activeLyric: '',
        },
      }),
      global: { stubs: uiStubs },
    });

    await wrapper.vm.$nextTick();

    const firstSlot = wrapper.findAll('.bento-slot')[0];
    const slotEl = firstSlot.element as HTMLElement;
    const initWidth = slotEl.style.width;
    const initHeight = slotEl.style.height;
    const initTransform = slotEl.style.transform;

    await firstSlot.find('.bento-card').trigger('click');
    await flushPromises();

    const focusedSlot = wrapper.find('.bento-slot--focused');
    expect(focusedSlot.exists()).toBe(true);
    expect(focusedSlot.element).toBe(slotEl);
    expect(parseFloat(slotEl.style.width)).toBeGreaterThan(parseFloat(initWidth));
    expect(parseFloat(slotEl.style.height)).toBeGreaterThan(parseFloat(initHeight));

    await wrapper.find('.focus-close-btn').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.bento-slot--focused').exists()).toBe(false);
    expect(slotEl.classList.contains('bento-slot--shrinking')).toBe(true);
    expect(slotEl.style.width).toBe(initWidth);
    expect(slotEl.style.height).toBe(initHeight);
    expect(slotEl.style.transform).toBe(initTransform);

    vi.advanceTimersByTime(500);
    await wrapper.vm.$nextTick();
    expect(slotEl.classList.contains('bento-slot--shrinking')).toBe(false);
  });

  it('keeps remapped neighbor DOM node intact and smoothly shrinks it when a song card expands', async () => {
    vi.useFakeTimers();
    const playlist = makeCollections().playlists[0];
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'playlist',
        activePlaylist: {
          list: playlist,
          editable: true,
          isRemote: false,
          loading: false,
          error: '',
          needsAuth: false,
          filter: '',
          sortReverse: false,
          activeLyric: '',
        },
      }),
      global: { stubs: uiStubs },
    });

    await wrapper.vm.$nextTick();

    const slotsBefore = wrapper.findAll('.bento-slot');
    const parseCoords = (el: HTMLElement) => {
      const match = el.style.transform.match(/translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px/);
      return match ? { x: parseFloat(match[1]), y: parseFloat(match[2]) } : null;
    };
    // Slot c:0:0:0 is the 2x2 card at right origin (162px, -macroH/2); c:0:0:4 sits at (+2*step, +1*step).
    const heroEntry = slotsBefore.find((s) => {
      const el = s.element as HTMLElement;
      const w = parseFloat(el.style.width);
      const h = parseFloat(el.style.height);
      const coords = parseCoords(el);
      if (!coords || w <= 250 || Math.abs(w - h) > 1 || Math.abs(coords.x - 162) > 1) return false;
      const cell = (w - 4) / 2;
      const step = cell + 4;
      return Math.abs(coords.y + 3 * step) < 2;
    });
    expect(heroEntry).toBeDefined();
    const heroEl = heroEntry!.element as HTMLElement;
    const heroCoords = parseCoords(heroEl)!;
    const step = (parseFloat(heroEl.style.width) - 4) / 2 + 4;
    const neighborEntry = slotsBefore.find((s) => {
      const el = s.element as HTMLElement;
      const coords = parseCoords(el);
      return (
        Boolean(coords) &&
        el !== heroEl &&
        Math.abs(coords!.x - (heroCoords.x + 2 * step)) < 2 &&
        Math.abs(coords!.y - (heroCoords.y + step)) < 2
      );
    });
    // Slot c:0:0:1 sits completely inside the expanded 3x3 target box at (+2*step, 0).
    const coveredEntry = slotsBefore.find((s) => {
      const el = s.element as HTMLElement;
      const coords = parseCoords(el);
      return (
        Boolean(coords) &&
        el !== heroEl &&
        Math.abs(coords!.x - (heroCoords.x + 2 * step)) < 2 &&
        Math.abs(coords!.y - heroCoords.y) < 2
      );
    });
    expect(neighborEntry).toBeDefined();
    expect(coveredEntry).toBeDefined();
    const neighborEl = neighborEntry!.element as HTMLElement;
    const neighborInitHeight = neighborEl.style.height;
    const neighborInitTransform = neighborEl.style.transform;
    const coveredEl = coveredEntry!.element as HTMLElement;
    const coveredInitTransform = coveredEl.style.transform;
    const coveredInitWidth = coveredEl.style.width;
    const coveredInitHeight = coveredEl.style.height;

    await heroEntry!.find('.bento-card').trigger('click');
    await flushPromises();

    expect(wrapper.find('.bento-slot--focused').element).toBe(heroEl);
    expect(wrapper.findAll('.bento-slot').some((s) => s.element === neighborEl)).toBe(true);
    expect(wrapper.findAll('.bento-slot').some((s) => s.element === coveredEl)).toBe(true);
    expect(wrapper.findAll('.bento-ghost-slot')).toHaveLength(0);
    expect(
      neighborEl.style.height !== neighborInitHeight ||
        neighborEl.style.transform !== neighborInitTransform
    ).toBe(true);
    expect(coveredEl.style.transform).not.toBe(coveredInitTransform);
    const expandedHeroWidth = parseFloat(heroEl.style.width);
    const expandedHeroHeight = parseFloat(heroEl.style.height);
    const expandedHeroCoords = parseCoords(heroEl)!;
    const coveredNextCoords = parseCoords(coveredEl)!;
    const coveredOverlapsHero =
      coveredNextCoords.x < expandedHeroCoords.x + expandedHeroWidth - 1 &&
      coveredNextCoords.x + parseFloat(coveredEl.style.width) > expandedHeroCoords.x + 1 &&
      coveredNextCoords.y < expandedHeroCoords.y + expandedHeroHeight - 1 &&
      coveredNextCoords.y + parseFloat(coveredEl.style.height) > expandedHeroCoords.y + 1;
    expect(coveredOverlapsHero).toBe(false);

    await wrapper.find('.focus-close-btn').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll('.bento-slot').some((s) => s.element === neighborEl)).toBe(true);
    expect(wrapper.findAll('.bento-slot').some((s) => s.element === coveredEl)).toBe(true);
    expect(neighborEl.style.height).toBe(neighborInitHeight);
    expect(neighborEl.style.transform).toBe(neighborInitTransform);
    expect(coveredEl.style.transform).toBe(coveredInitTransform);
    expect(coveredEl.style.width).toBe(coveredInitWidth);
    expect(coveredEl.style.height).toBe(coveredInitHeight);
  });

  it('keeps cards empty while remote covers load and flips each card 180deg once settled', async () => {
    vi.useFakeTimers();
    const OriginalImage = globalThis.Image;
    const created: Array<{
      src: string;
      referrerPolicy: string;
      triggerLoad: () => void;
      triggerError: () => void;
    }> = [];

    class MockImage {
      complete = false;
      naturalWidth = 0;
      referrerPolicy = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      private record: {
        src: string;
        referrerPolicy: string;
        triggerLoad: () => void;
        triggerError: () => void;
      };

      constructor() {
        this.record = {
          src: '',
          referrerPolicy: '',
          triggerLoad: () => {
            this.complete = true;
            this.naturalWidth = 420;
            this.onload?.();
          },
          triggerError: () => {
            this.onerror?.();
          },
        };
      }

      get src() {
        return this._src;
      }

      set src(value: string) {
        this._src = value;
        this.record.src = value;
        this.record.referrerPolicy = this.referrerPolicy;
        created.push(this.record);
      }

      decode() {
        return Promise.resolve();
      }
    }

    globalThis.Image = MockImage as unknown as typeof Image;

    try {
      const remoteA: MusicSong = {
        ref: 'netease:2001',
        sourceId: 'netease',
        sourceSongId: '2001',
        title: '曲目甲',
        artists: [{ name: '歌手A' }],
        coverUrl: 'https://p1.music.126.net/a.jpg',
        durationMs: 200_000,
        availability: 'playable',
      };
      const remoteB: MusicSong = {
        ref: 'netease:2002',
        sourceId: 'netease',
        sourceSongId: '2002',
        title: '曲目乙',
        artists: [{ name: '歌手B' }],
        coverUrl: 'https://p1.music.126.net/b.jpg',
        durationMs: 210_000,
        availability: 'playable',
      };
      const playlist: MusicPlaylist = {
        id: 'pl-img-gate',
        name: '封面等待',
        description: '',
        tags: [],
        items: [remoteA, remoteB],
      };

      wrapper = mount(MusicLibraryHome, {
        props: baseProps({
          pillarMode: 'playlist',
          activePlaylist: {
            list: playlist,
            editable: false,
            isRemote: true,
            loading: false,
            error: '',
            needsAuth: false,
            filter: '',
            sortReverse: false,
            activeLyric: '',
          },
        }),
        global: { stubs: uiStubs },
      });

      await flushPromises();

      const totalSlots = wrapper.findAll('.bento-slot').length;
      expect(totalSlots).toBeGreaterThan(2);
      expect(wrapper.findAll('.canvas-world .bento-slot .bento-card--empty')).toHaveLength(
        totalSlots
      );
      expect(wrapper.findAll('.canvas-world .bento-slot .bento-flipper')).toHaveLength(0);
      expect(wrapper.findAll('.canvas-world .bento-slot .card-copy')).toHaveLength(0);
      expect(wrapper.findAll('.canvas-world .bento-slot img')).toHaveLength(0);

      const reqA = created.filter((entry) => entry.src.includes('/a.jpg'));
      const reqB = created.filter((entry) => entry.src.includes('/b.jpg'));
      expect(reqA).toHaveLength(1);
      expect(reqB).toHaveLength(1);
      expect(reqA[0].src).toContain('param=420y420');
      expect(reqA[0].referrerPolicy).toBe('no-referrer');
      expect(reqB[0].src).toContain('param=420y420');

      reqA[0].triggerLoad();
      await flushPromises();

      const flippingA = wrapper.findAll('.canvas-world .bento-slot--flipping');
      expect(flippingA.length).toBeGreaterThan(0);
      expect(flippingA[0].find('.bento-face--front .bento-card--empty').exists()).toBe(true);
      expect(flippingA[0].find('.bento-face--back').text()).toContain('曲目甲');
      expect(flippingA[0].find('.bento-face--back img').exists()).toBe(true);
      expect(
        wrapper.findAll('.canvas-world .bento-slot > .bento-card--empty').length
      ).toBeGreaterThan(0);

      vi.advanceTimersByTime(40);
      await wrapper.vm.$nextTick();
      expect(flippingA[0].find('.bento-flipper').attributes('style')).toContain('rotateY(180deg)');

      vi.advanceTimersByTime(1100);
      await wrapper.vm.$nextTick();
      expect(wrapper.findAll('.canvas-world .bento-slot--flipping')).toHaveLength(0);
      expect(
        wrapper.findAll('.canvas-world .bento-slot > .bento-card--empty').length
      ).toBeGreaterThan(0);

      reqB[0].triggerError();
      await flushPromises();

      const flippingB = wrapper.findAll('.canvas-world .bento-slot--flipping');
      expect(flippingB.length).toBeGreaterThan(0);
      expect(flippingB[0].find('.bento-face--back').text()).toContain('曲目乙');
      expect(wrapper.findAll('.canvas-world .bento-slot > .bento-card--empty')).toHaveLength(0);
    } finally {
      globalThis.Image = OriginalImage;
    }
  });

  it('applies tilted stage transition only on concrete song wall views', async () => {
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({ pillarMode: 'library', activeSource: 'guyan' }),
      global: { stubs: uiStubs },
    });
    expect(wrapper.find('.canvas-stage').classes()).not.toContain('canvas-stage--tilted');

    await wrapper.setProps({ activeSource: 'local' });
    expect(wrapper.find('.canvas-stage').classes()).toContain('canvas-stage--tilted');

    await wrapper.setProps({ activeSource: 'guyan', pillarMode: 'search' });
    expect(wrapper.find('.canvas-stage').classes()).not.toContain('canvas-stage--tilted');

    await wrapper.setProps({ pillarMode: 'playlist' });
    expect(wrapper.find('.canvas-stage').classes()).toContain('canvas-stage--tilted');
  });

  it('opens a virtual, filtered playlist in the upright pillar and plays in displayed order', async () => {
    const items = Array.from({ length: 1000 }, (_, i) => song(String(i), '歌曲' + i));
    const activePlaylist = {
      list: { ...makeCollections().playlists[0], items },
      editable: true,
      isRemote: false,
      loading: false,
      error: '',
      needsAuth: false,
      filter: '歌曲9',
      sortReverse: true,
      activeLyric: '',
    };
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({ pillarMode: 'playlist', activePlaylist }),
      global: { stubs: uiStubs },
    });
    await wrapper.get('[aria-label="显示歌单列表"]').trigger('click');
    expect(wrapper.find('.canvas-stage').classes()).not.toContain('canvas-stage--tilted');
    wrapper.unmount();
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({ pillarMode: 'playlist', activePlaylist }),
      global: { stubs: uiStubs },
    });
    expect(wrapper.get('[aria-label="收起歌单列表"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.findAll('.pillar-track-row').length).toBeLessThan(20);
    expect(wrapper.get('.track-play').text()).toContain('歌曲999');
    await wrapper.findAll('.track-play')[1].trigger('click');
    expect(wrapper.emitted('play-card')?.[0]).toEqual([
      items.filter((item) => item.title.startsWith('歌曲9')).reverse(),
      1,
    ]);
    await wrapper.get('[aria-label="收起歌单列表"]').trigger('click');
    expect(wrapper.find('.canvas-stage').classes()).toContain('canvas-stage--tilted');
    expect(wrapper.find('.focal-frame').exists()).toBe(true);
  });

  it('keeps a dismissed search drawer closed on late results and reopens it without clearing the wall', async () => {
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({ pillarMode: 'search', searchQuery: '云', searchLoading: true }),
      global: { stubs: uiStubs },
    });
    await wrapper.get('[aria-label="收起搜索结果"]').trigger('click');
    await wrapper.setProps({
      searchLoading: false,
      searchResults: Array.from({ length: 500 }, (_, i) => song(String(i), '云' + i)),
    });
    expect(wrapper.find('.search-drawer').exists()).toBe(false);
    expect(wrapper.find('.bento-card').exists()).toBe(true);
    await wrapper.get('.search-stats .stub-btn').trigger('click');
    expect(wrapper.find('.search-drawer').exists()).toBe(true);
    expect(wrapper.findAll('.pillar-track-row').length).toBeLessThan(20);
  });

  it('renders irregular Bento spans (not uniform squares) for song cards in playlist detail mode', () => {
    const playlist = makeCollections().playlists[0];
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'playlist',
        activePlaylist: {
          list: playlist,
          editable: true,
          isRemote: false,
          loading: false,
          error: '',
          needsAuth: false,
          filter: '',
          sortReverse: false,
          activeLyric: '',
        },
      }),
      global: { stubs: uiStubs },
    });

    const spans = new Set(
      wrapper
        .findAll('.bento-card')
        .map((card) =>
          card.classes().find((cls) => cls.startsWith('bento-card--') && cls.includes('x'))
        )
    );
    expect(spans.size).toBeGreaterThanOrEqual(3);
  });

  it('renders skeleton placeholder cards while remote collection data is loading', () => {
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        activeSource: 'netease',
        remoteSectionState: {
          items: [],
          loading: true,
          error: '',
          needsAuth: false,
          loaded: false,
        },
      }),
      global: { stubs: uiStubs },
    });

    expect(wrapper.findAll('.bento-card--skeleton').length).toBeGreaterThanOrEqual(8);
  });

  it('shows placeholders immediately on unloaded remote switch and never replays stagger after flip reveal', async () => {
    vi.useFakeTimers();
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        activeSource: 'guyan',
        remoteSectionState: emptyRemoteState(),
      }),
      global: { stubs: uiStubs },
    });

    await wrapper.vm.$nextTick();

    await wrapper.setProps({
      activeSource: 'netease',
      remoteSectionState: {
        items: [],
        loading: false,
        error: '',
        needsAuth: false,
        loaded: false,
      },
    });
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll('.bento-card--skeleton').length).toBeGreaterThanOrEqual(8);
    expect(wrapper.findAll('.bento-slot--stagger')).toHaveLength(0);

    await wrapper.setProps({
      remoteSectionState: {
        items: [],
        loading: true,
        error: '',
        needsAuth: false,
        loaded: false,
      },
    });
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll('.bento-card--skeleton').length).toBeGreaterThanOrEqual(8);
    expect(wrapper.findAll('.bento-slot--stagger')).toHaveLength(0);

    await wrapper.setProps({
      remoteSectionState: {
        items: [
          {
            id: 'rc-1',
            sourceId: 'netease',
            kind: 'playlist',
            title: '网易精选',
          },
        ],
        loading: false,
        error: '',
        needsAuth: false,
        loaded: true,
      },
    });
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll('.canvas-world .bento-slot--flipping').length).toBeGreaterThan(0);
    expect(wrapper.findAll('.bento-slot--stagger')).toHaveLength(0);

    vi.advanceTimersByTime(40);
    await wrapper.vm.$nextTick();
    expect(wrapper.findAll('.bento-slot--stagger')).toHaveLength(0);

    vi.advanceTimersByTime(700);
    await wrapper.vm.$nextTick();
    expect(wrapper.findAll('.bento-slot--stagger')).toHaveLength(0);

    vi.advanceTimersByTime(300);
    await wrapper.vm.$nextTick();
    expect(wrapper.findAll('.canvas-world .bento-slot--flipping')).toHaveLength(0);
    expect(wrapper.findAll('.bento-slot--stagger')).toHaveLength(0);
  });

  it('emits open-remote-quick when clicking NetEase Liked Music instead of showing playlist card', async () => {
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        activeSource: 'netease',
      }),
      global: { stubs: uiStubs },
    });

    const likedLink = wrapper
      .findAll('.menu-link')
      .find((node) => node.text().includes('我喜欢的音乐'));
    expect(likedLink).toBeDefined();
    await likedLink!.trigger('click');
    expect(wrapper.emitted('open-remote-quick')).toEqual([['favorites']]);
  });

  it('upgrades remote-quick placeholder ID to real ID without double pillar flip or skipped card flip', async () => {
    vi.useFakeTimers();
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        activeSource: 'netease',
        pillarMode: 'library',
      }),
      global: { stubs: uiStubs },
    });

    const likedLink = wrapper
      .findAll('.menu-link')
      .find((node) => node.text().includes('我喜欢的音乐'));
    expect(likedLink).toBeDefined();
    await likedLink!.trigger('click');
    expect(wrapper.emitted('open-remote-quick')).toEqual([['favorites']]);

    await wrapper.setProps({
      pillarMode: 'playlist',
      activePlaylist: {
        list: {
          id: 'remote-quick:favorites',
          name: '我喜欢的音乐',
          description: '',
          tags: [],
          items: [],
        },
        editable: false,
        isRemote: true,
        loading: true,
        error: '',
        needsAuth: false,
        filter: '',
        sortReverse: false,
        activeLyric: '',
      },
    });
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.empty-wall-card').exists()).toBe(false);
    expect(wrapper.findAll('.bento-card--skeleton').length).toBeGreaterThan(0);
    expect(wrapper.find('.pillar-flipper').exists()).toBe(true);

    vi.advanceTimersByTime(720);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.pillar-flipper').exists()).toBe(false);

    await wrapper.setProps({
      activePlaylist: {
        list: {
          id: 'remote:123456',
          name: '我喜欢的音乐',
          description: '',
          tags: [],
          items: [song('fav-1', '白露'), song('fav-2', '秋色')],
        },
        editable: false,
        isRemote: true,
        loading: false,
        error: '',
        needsAuth: false,
        filter: '',
        sortReverse: false,
        activeLyric: '',
      },
    });
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.pillar-flipper').exists()).toBe(false);
    expect(wrapper.findAll('.canvas-world .bento-slot--flipping').length).toBeGreaterThan(0);
  });

  it('does not prevent default wheel events originating inside search drawer SVG icons', async () => {
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({
        pillarMode: 'search',
        searchQuery: '秋色',
        searchResults: [song('s-1', '秋色', '星尘')],
      }),
      global: { stubs: uiStubs },
    });

    const drawer = wrapper.find('.search-drawer');
    expect(drawer.exists()).toBe(true);

    const svg = drawer.find('svg').element;
    const wheelEvent = new WheelEvent('wheel', {
      deltaY: 120,
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    svg.dispatchEvent(wheelEvent);
    expect(wheelEvent.defaultPrevented).toBe(false);
  });

  it('keeps GuYan nav free of Explore and Albums and shows local song list inside Local tab', () => {
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({ activeSource: 'guyan' }),
      global: { stubs: uiStubs },
    });
    expect(wrapper.text()).toContain('GuYan');
    expect(wrapper.text()).not.toContain('探索');
    expect(wrapper.text()).not.toContain('专辑');

    wrapper.unmount();
    wrapper = mount(MusicLibraryHome, {
      props: baseProps({ activeSource: 'local', local: [song('l-1', '晨雾')] }),
      global: { stubs: uiStubs },
    });
    expect(wrapper.findAll('.pillar-track-row')).toHaveLength(1);
    expect(wrapper.find('.pillar-track-row').text()).toContain('晨雾');
  });
});

describe('MusicControls morphing capsule player', () => {
  it('keeps the queue attached to the expanded player and forwards absolute indices', async () => {
    const items = Array.from({ length: 300 }, (_, i) => song(String(i), '曲目' + i));
    wrapper = mount(MusicControls, {
      props: {
        queue: { items, currentIndex: 1, version: 1, loopMode: 'off' },
        queueOpen: true,
        state: null,
        song: items[1],
        duration: 310,
        position: 0,
        expanded: false,
        liked: false,
      },
      global: { stubs: uiStubs },
    });
    expect(wrapper.find('.capsule-player--expanded .capsule-queue').exists()).toBe(true);
    expect(wrapper.findAll('.pillar-track-row').length).toBeLessThan(20);
    expect(wrapper.get('.pillar-track-row--active').text()).toContain('曲目1');
    await wrapper.findAll('.track-play')[2].trigger('click');
    await wrapper.findAll('[aria-label="移出队列"]')[3].trigger('click');
    expect(wrapper.emitted('queue')).toEqual([
      [{ action: 'play', index: 2 }],
      [{ action: 'remove', index: 3 }],
    ]);
    await wrapper.get('[aria-label="收起播放队列"]').trigger('click');
    expect(wrapper.emitted('closeQueue')).toHaveLength(1);
  });

  it('starts collapsed with zero-padded timestamps and expands smoothly on hover', async () => {
    vi.useFakeTimers();
    const active = song('1', '秋色', '星尘');
    wrapper = mount(MusicControls, {
      props: {
        queue: { items: [active], currentIndex: 0, version: 1, loopMode: 'off' },
        state: {
          playerId: 'p1',
          status: 'paused',
          position: 19,
          duration: 310,
          volume: 0.8,
          muted: false,
          rate: 1,
          seekable: true,
          buffered: 310,
          sampledAt: Date.now(),
          sequence: 1,
        },
        song: active,
        duration: 310,
        position: 19,
        expanded: false,
        liked: false,
      },
      global: { stubs: uiStubs },
    });

    const capsule = wrapper.find('.capsule-player');
    expect(capsule.classes()).not.toContain('capsule-player--expanded');
    expect(capsule.text()).toContain('00:19');
    expect(capsule.text()).toContain('05:10');

    await capsule.trigger('mouseenter');
    expect(capsule.classes()).toContain('capsule-player--expanded');

    await capsule.trigger('mouseleave');
    vi.advanceTimersByTime(160);
    await wrapper.vm.$nextTick();
    expect(capsule.classes()).not.toContain('capsule-player--expanded');
  });

  it('shows locate button when canLocate is true and emits locate on click', async () => {
    const active = song('1', '秋色', '星尘');
    wrapper = mount(MusicControls, {
      props: {
        queue: { items: [active], currentIndex: 0, version: 1, loopMode: 'off' },
        state: {
          playerId: 'p1',
          status: 'paused',
          position: 10,
          duration: 200,
          volume: 0.8,
          muted: false,
          rate: 1,
          seekable: true,
          buffered: 200,
          sampledAt: Date.now(),
          sequence: 1,
        },
        song: active,
        duration: 200,
        position: 10,
        expanded: false,
        liked: false,
        canLocate: true,
      },
      global: { stubs: uiStubs },
    });

    const locateBtn = wrapper.find('.capsule-locate-btn');
    expect(locateBtn.exists()).toBe(true);
    await locateBtn.trigger('click');
    expect(wrapper.emitted('locate')).toHaveLength(1);

    await wrapper.setProps({ canLocate: false });
    expect(wrapper.find('.capsule-locate-btn').exists()).toBe(false);
  });

  it('keeps the vertical volume popover open across hover transition and drag', async () => {
    vi.useFakeTimers();
    const active = song('1', '秋色', '星尘');
    wrapper = mount(MusicControls, {
      props: {
        queue: { items: [active], currentIndex: 0, version: 1, loopMode: 'off' },
        state: {
          playerId: 'p1',
          status: 'playing',
          position: 10,
          duration: 200,
          volume: 0.72,
          muted: false,
          rate: 1,
          seekable: true,
          buffered: 200,
          sampledAt: Date.now(),
          sequence: 1,
        },
        song: active,
        duration: 200,
        position: 10,
        expanded: false,
        liked: false,
      },
      global: { stubs: uiStubs },
    });

    const capsule = wrapper.find('.capsule-player');
    const volumeWrap = wrapper.find('.capsule-volume');

    await capsule.trigger('mouseenter');
    await volumeWrap.trigger('mouseenter');
    const popover = wrapper.find('.capsule-volume-popover');
    expect(popover.exists()).toBe(true);
    expect(popover.text()).toContain('72%');
    expect(wrapper.find('.capsule-volume-range').attributes('aria-orientation')).toBe('vertical');

    // Leaving the trigger briefly while moving to the popover keeps it open.
    await volumeWrap.trigger('mouseleave');
    vi.advanceTimersByTime(100);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.capsule-volume-popover').exists()).toBe(true);

    await popover.trigger('mouseenter');
    vi.advanceTimersByTime(250);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.capsule-volume-popover').exists()).toBe(true);

    // Dragging protects both popover and capsule from collapsing until pointerup.
    await popover.trigger('pointerdown');
    await volumeWrap.trigger('mouseleave');
    await capsule.trigger('mouseleave');
    vi.advanceTimersByTime(300);
    await wrapper.vm.$nextTick();
    expect(capsule.classes()).toContain('capsule-player--expanded');
    expect(wrapper.find('.capsule-volume-popover').exists()).toBe(true);

    window.dispatchEvent(new Event('pointerup'));
    vi.advanceTimersByTime(200);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.capsule-volume-popover').exists()).toBe(false);
    expect(capsule.classes()).not.toContain('capsule-player--expanded');
  });

  it('adjusts volume with mouse wheel, clamps bounds, and unmutes when scrolling up', async () => {
    const setVolume = vi.fn(async () => undefined);
    const setMuted = vi.fn(async () => undefined);
    const previousApi = window.musicApi;
    Object.defineProperty(window, 'musicApi', {
      configurable: true,
      value: { ...previousApi, setVolume, setMuted },
    });
    try {
      const active = song('1', '秋色', '星尘');
      wrapper = mount(MusicControls, {
        props: {
          queue: { items: [active], currentIndex: 0, version: 1, loopMode: 'off' },
          state: {
            playerId: 'p1',
            status: 'playing',
            position: 10,
            duration: 200,
            volume: 0.5,
            muted: false,
            rate: 1,
            seekable: true,
            buffered: 200,
            sampledAt: Date.now(),
            sequence: 1,
          },
          song: active,
          duration: 200,
          position: 10,
          expanded: false,
          liked: false,
        },
        global: { stubs: uiStubs },
      });

      const volumeWrap = wrapper.find('.capsule-volume');

      // Two consecutive wheel-up ticks accumulate smoothly by 1% each before props update.
      await volumeWrap.trigger('wheel', { deltaY: -120 });
      await volumeWrap.trigger('wheel', { deltaY: -120 });
      expect(wrapper.find('.capsule-volume-popover').exists()).toBe(true);
      expect(wrapper.find('.capsule-volume-value').text()).toBe('52%');

      // Wheel down lowers volume by 1%.
      await volumeWrap.trigger('wheel', { deltaY: 120 });
      expect(wrapper.find('.capsule-volume-value').text()).toBe('51%');

      const commands = wrapper.emitted('command') as Array<[() => Promise<unknown> | undefined]>;
      expect(commands).toHaveLength(3);
      for (const [run] of commands) await run();
      expect(setVolume.mock.calls).toEqual([[0.51], [0.52], [0.51]]);
      expect(setMuted).not.toHaveBeenCalled();

      // Scrolling up while muted unmutes and raises volume from 0 by 1%.
      setVolume.mockClear();
      setMuted.mockClear();
      await wrapper.setProps({
        state: {
          playerId: 'p1',
          status: 'playing',
          position: 10,
          duration: 200,
          volume: 0.51,
          muted: true,
          rate: 1,
          seekable: true,
          buffered: 200,
          sampledAt: Date.now(),
          sequence: 2,
        },
      });
      await volumeWrap.trigger('wheel', { deltaY: -100 });
      const nextCommands = wrapper.emitted('command') as Array<
        [() => Promise<unknown> | undefined]
      >;
      await nextCommands[nextCommands.length - 1][0]();
      expect(setMuted).toHaveBeenCalledWith(false);
      expect(setVolume).toHaveBeenCalledWith(0.01);

      // Scrolling past bounds clamps to [0, 1] without emitting redundant commands.
      const countBeforeFloor = nextCommands.length;
      await volumeWrap.trigger('wheel', { deltaY: 120 });
      await volumeWrap.trigger('wheel', { deltaY: 120 });
      expect(wrapper.find('.capsule-volume-value').text()).toBe('0%');
      expect((wrapper.emitted('command') as unknown[]).length).toBe(countBeforeFloor + 1);
    } finally {
      Object.defineProperty(window, 'musicApi', {
        configurable: true,
        value: previousApi,
      });
    }
  });
});

describe('Music and topbar style selector hygiene', () => {
  it('wraps full selectors inside :global() and avoids :global() in non-scoped topbar.scss', () => {
    const musicDir = dirname(fileURLToPath(import.meta.url));
    const scopedFiles = [
      'MusicLibraryHome.vue',
      'MusicPage.scss',
      'MusicControls.vue',
      'MusicPillarContent.vue',
      'MusicSongFocusCard.vue',
    ];
    for (const file of scopedFiles) {
      const source = readFileSync(resolve(musicDir, file), 'utf8');
      expect(source, file).not.toMatch(/:global\([^)]+\)\s+[.#a-zA-Z]/);
    }

    const topbarSource = readFileSync(
      resolve(musicDir, '../../components/topbar/topbar.scss'),
      'utf8'
    );
    expect(topbarSource).not.toContain(':global(');
  });

  it('removes card borders, per-badge backdrop-filter, and per-slot will-change in MusicLibraryHome', () => {
    const musicDir = dirname(fileURLToPath(import.meta.url));
    const homeSource = readFileSync(resolve(musicDir, 'MusicLibraryHome.vue'), 'utf8');
    expect(homeSource).not.toContain('border-color: var(--card-border-active)');

    const cardRule = homeSource.match(/^\.bento-card\s*\{[^}]*\}/m);
    expect(cardRule).not.toBeNull();
    expect(cardRule![0]).toContain('border: none');
    const layoutRadius = 'border-radius: var(--ui-layout-card-radius, 0px)';
    expect(cardRule![0]).toContain(layoutRadius);

    const skeletonRule = homeSource.match(/^\.bento-card--skeleton\s*\{[^}]*\}/m);
    expect(skeletonRule).not.toBeNull();
    expect(skeletonRule![0]).toContain('border: none');
    expect(skeletonRule![0]).not.toContain('border-radius:');

    const emptyCardRule = homeSource.match(/^\.empty-wall-card\s*\{[^}]*\}/m);
    expect(emptyCardRule).not.toBeNull();
    expect(emptyCardRule![0]).not.toMatch(/border\s*:/);
    expect(emptyCardRule![0]).toContain(layoutRadius);

    const badgeRule = homeSource.match(/^\.card-badge\s*\{[^}]*\}/m);
    expect(badgeRule).not.toBeNull();
    expect(badgeRule![0]).not.toContain('backdrop-filter');
    expect(badgeRule![0]).not.toMatch(/border\s*:/);
    expect(badgeRule![0]).toContain('border-radius: 0');

    const slotRule = homeSource.match(/^\.bento-slot\s*\{[^}]*\}/m);
    expect(slotRule).not.toBeNull();
    expect(slotRule![0]).not.toContain('will-change: transform');
    expect(slotRule![0]).toContain('transition:');
    expect(slotRule![0]).toContain('transform');
    expect(slotRule![0]).toContain('width');
    expect(slotRule![0]).toContain('height');

    const focusCardSource = readFileSync(resolve(musicDir, 'MusicSongFocusCard.vue'), 'utf8');
    const focusRule = focusCardSource.match(/^\.song-focus-card\s*\{[^}]*\}/m);
    expect(focusRule).not.toBeNull();
    expect(focusRule![0]).toContain('border: none');
    expect(focusRule![0]).toContain(layoutRadius);
    expect(focusRule![0]).not.toContain('perspective:');
    const faceRule = focusCardSource.match(/^\.focus-face\s*\{[^}]*\}/m);
    expect(faceRule).not.toBeNull();
    expect(faceRule![0]).toContain('contain: layout paint style');
    expect(faceRule![0]).toContain('border-radius: inherit');
    expect(faceRule![0]).not.toContain('box-shadow:');
    expect(faceRule![0]).not.toContain('backface-visibility:');
    expect(focusCardSource).toContain(':size="420"');
    expect(focusCardSource).not.toContain(':size="640"');

    const pageSource = readFileSync(resolve(musicDir, 'MusicPage.vue'), 'utf8');
    expect(pageSource).not.toContain('v-show="!lyricFocusOpen"');
    expect(pageSource).toContain('@locate="locatePlayingCard"');
    expect(pageSource).toContain('corner-btn--locate');
  });
});
