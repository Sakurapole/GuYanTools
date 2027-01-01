import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { MusicCommentPage, MusicSong, MusicSourceInfo } from '@/contracts/music';
import MusicCommentsDialog from './MusicCommentsDialog.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

const song: MusicSong = {
  ref: 'demo:42',
  sourceId: 'demo',
  sourceSongId: '42',
  title: '春日',
  artists: [],
  availability: 'playable',
};
const item = {
  id: 'c1',
  author: '听众',
  content: '<b>正文</b>',
  likeCount: 8,
  liked: false,
  replyCount: 3,
};
const first = { items: [item], hasMore: true, nextOffset: 20, nextCursor: 'cursor1', total: 32 };

async function open(capabilities: MusicSourceInfo['capabilities'], signedIn = true) {
  const api = {
    listComments: vi.fn().mockResolvedValue(first),
    mutateComment: vi.fn().mockResolvedValue(undefined),
    getSourceAuthState: vi
      .fn()
      .mockResolvedValue({ status: signedIn ? 'signed-in' : 'signed-out', nickname: '测试用户' }),
  };
  vi.stubGlobal('musicApi', api);
  const page = mount(MusicCommentsDialog, {
    props: { song, source: { id: 'demo', displayName: '平台', capabilities }, suspended: false },
    global: {
      stubs: {
        MusicArtwork: true,
        MusicIcon: true,
        UiDialog: { template: '<div><slot name="header"/><slot/><slot name="footer"/></div>' },
        UiIconButton: { template: '<button><slot/></button>' },
        UiButton: { template: '<button><slot/></button>' },
        UiScrollbar: { methods: { scrollTo: vi.fn() }, template: '<div><slot/></div>' },
        UiTextarea: {
          props: ['modelValue'],
          methods: { focus: vi.fn() },
          template: `<textarea :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />`,
        },
      },
    },
  });
  await flushPromises();
  return { page, api };
}

describe('music platform comments', () => {
  it('keeps anonymous reads separate from writes, renders text and merges cursor pages', async () => {
    const { page, api } = await open(['comments']);
    expect(api.getSourceAuthState).not.toHaveBeenCalled();
    expect(page.find('textarea').exists()).toBe(false);
    expect(page.find('button.praise').exists()).toBe(false);
    expect(page.get('.body p').text()).toBe('<b>正文</b>');
    expect(page.find('.body b').exists()).toBe(false);
    api.listComments.mockResolvedValueOnce({
      items: [item, { ...item, id: 'c2', content: '第二条' }],
      hasMore: false,
    });
    await page.get('.more').trigger('click');
    await flushPromises();
    expect(api.listComments).toHaveBeenLastCalledWith(song, {
      sort: 'hot',
      offset: 20,
      limit: 20,
      cursor: 'cursor1',
    });
    expect(page.findAll('.comment')).toHaveLength(2);
    expect(page.find('.more').exists()).toBe(false);
  });

  it('ignores slow responses after changing sort and supports empty and retry states', async () => {
    const { page, api } = await open(['comments']);
    const slow = Promise.withResolvers<MusicCommentPage>();
    api.listComments
      .mockReturnValueOnce(slow.promise)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ items: [], hasMore: false });
    await page.get('.more').trigger('click');
    await page.findAll('.filters button')[1].trigger('click');
    await flushPromises();
    expect(page.get('[role="alert"]').text()).toContain('网络');
    await page.get('.feedback button').trigger('click');
    await flushPromises();
    slow.resolve(first);
    await flushPromises();
    expect(page.get('.empty').text()).toContain('暂无评论');
    expect(page.find('.comment').exists()).toBe(false);
  });

  it('keeps a failed reply draft, disables duplicate sends and updates likes only after confirmation', async () => {
    const { page, api } = await open([
      'comments',
      'comments.replies',
      'comments.like',
      'comments.write',
      'auth',
    ]);
    const like = Promise.withResolvers<void>();
    api.mutateComment.mockReturnValueOnce(like.promise);
    await page.get('.praise').trigger('click');
    expect(page.get('.praise').text()).toBe('8');
    expect(api.mutateComment).toHaveBeenCalledWith(song, {
      action: 'setLike',
      liked: true,
      commentId: 'c1',
    });
    like.resolve();
    await flushPromises();
    expect(page.get('.praise').text()).toBe('9');
    await page.get('.thread').trigger('click');
    await flushPromises();
    expect(api.listComments).toHaveBeenLastCalledWith(song, {
      sort: 'latest',
      limit: 20,
      offset: 0,
      parentId: 'c1',
    });
    await page.get('.parent button').trigger('click');
    await page.get('textarea').setValue('  回复内容  ');
    api.mutateComment.mockRejectedValueOnce(new Error('MUSIC_SOURCE_WRITE_FAILED'));
    await page.get('.send button').trigger('click');
    await flushPromises();
    expect(page.get('textarea').element.value.trim()).toBe('回复内容');
    expect(page.get('[role="alert"]').text()).toContain('刷新评论');
    await page.get('.feedback button').trigger('click');
    await flushPromises();
    expect(api.listComments).toHaveBeenLastCalledWith(song, expect.objectContaining({ offset: 0 }));
    const send = Promise.withResolvers<void>();
    api.mutateComment.mockReturnValueOnce(send.promise);
    await page.get('.send button').trigger('click');
    await page.get('.send button').trigger('click');
    expect(page.get('.reply-target button').attributes('disabled')).toBeDefined();
    expect(api.mutateComment).toHaveBeenCalledTimes(3);
    expect(api.mutateComment).toHaveBeenLastCalledWith(song, {
      action: 'publish',
      content: '回复内容',
      replyToId: 'c1',
    });
    send.resolve();
    await flushPromises();
    expect(page.get('textarea').element.value).toBe('');
    expect(page.text()).toContain('回复已发送');
  });

  it('preserves the reply and draft across expired login without posting on return', async () => {
    const { page, api } = await open(['comments', 'comments.write', 'auth']);
    await page.get('.actions button').trigger('click');
    await page.get('textarea').setValue('还没发送的回复');
    api.mutateComment.mockRejectedValueOnce(new Error('auth-required'));
    await page.get('.send button').trigger('click');
    await flushPromises();
    await page.get('.login button').trigger('click');
    await page.setProps({ suspended: true });
    const login = Promise.withResolvers<{ status: string }>();
    api.getSourceAuthState.mockReturnValueOnce(login.promise);
    await page.setProps({ suspended: false });
    await flushPromises();
    expect(page.find('.login').exists()).toBe(false);
    expect(page.find('textarea').exists()).toBe(false);
    expect(page.find('.comment').exists()).toBe(true);
    login.resolve({ status: 'signed-in' });
    await flushPromises();
    expect(page.get('textarea').element.value).toBe('还没发送的回复');
    expect(page.get('.reply-target').text()).toContain('听众');
    expect(api.mutateComment).toHaveBeenCalledTimes(1);
  });

  it('retries the correct cursor after a failed page without losing existing comments', async () => {
    const { page, api } = await open(['comments']);
    api.listComments.mockRejectedValueOnce(new Error('network'));
    await page.get('.more').trigger('click');
    await flushPromises();
    expect(page.findAll('.comment')).toHaveLength(1);
    await page.get('.feedback button').trigger('click');
    await flushPromises();
    expect(api.listComments).toHaveBeenLastCalledWith(
      song,
      expect.objectContaining({ offset: 20, cursor: 'cursor1' })
    );
  });

  it('requests authentication on the target source and never submits on login', async () => {
    const { page, api } = await open(['comments', 'comments.write', 'auth'], false);
    await page.get('.login button').trigger('click');
    expect(page.emitted('login')).toEqual([['demo']]);
    await page.setProps({ suspended: true });
    api.getSourceAuthState.mockResolvedValue({ status: 'signed-in' });
    await page.setProps({ suspended: false });
    await flushPromises();
    expect(page.find('textarea').exists()).toBe(true);
    expect(api.mutateComment).not.toHaveBeenCalled();
    await page.get('textarea').setValue('评论');
    await page.get('.send button').trigger('click');
    await flushPromises();
    expect(api.mutateComment).toHaveBeenCalledWith(song, { action: 'publish', content: '评论' });
    expect(api.listComments).toHaveBeenLastCalledWith(song, {
      sort: 'latest',
      limit: 20,
      offset: 0,
    });
  });
});
