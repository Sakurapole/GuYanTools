import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { songComments } from '../api/comments.mjs';
import { createNeteaseSource } from '../src/netease.ts';

const track = { sourceId: 'netease', sourceSongId: '73' };
const query = { sort: 'hot', limit: 20, offset: 0 };
const base = 'http://127.0.0.1:27163';
function source(fetch, signedIn = false) {
  const secrets = signedIn
    ? { 'netease.cookie': 'MUSIC_U=test', 'netease.cookie.origin': 'loopback' }
    : {};
  return createNeteaseSource(
    {
      settings: { list: async () => ({ apiBase: base, allowLocalApi: true }) },
      network: { fetch },
      secrets: { get: async (key) => secrets[key] },
    },
    new AbortController().signal
  );
}

test('reads hot, chronological and nested song comments with separate cursors', async () => {
  const requests = [];
  const api = source(async (input) => {
    assert.equal(input.credential, undefined);
    requests.push(new URL(input.url));
    return {
      status: 200,
      body: {
        code: 200,
        data: {
          totalCount: 5,
          hasMore: true,
          cursor: '1234',
          comments: [
            {
              commentId: 45,
              content: '内容',
              user: { nickname: '听众', avatarUrl: 'http://img.example.org/1' },
              liked: true,
              likedCount: 10,
              time: 12345,
              showFloorComment: { replyCount: 3 },
              beReplied: [{ user: { nickname: '上层' }, content: '原文' }],
            },
          ],
        },
      },
    };
  });
  const hot = await api.listComments(track, query);
  assert.equal(hot.items[0].author, '听众');
  assert.equal(hot.items[0].avatarUrl, 'https://img.example.org/1');
  assert.equal(hot.items[0].replyCount, 3);
  assert.equal(hot.items[0].replyTo.content, '原文');
  assert.equal(hot.items[0].liked, true);
  assert.equal(hot.total, 5);
  assert.equal(requests[0].searchParams.get('sortType'), '2');
  const latest = await api.listComments(track, {
    ...query,
    sort: 'latest',
    offset: 20,
    cursor: '111',
  });
  assert.equal(requests[1].searchParams.get('sortType'), '3');
  assert.equal(requests[1].searchParams.get('pageNo'), '2');
  assert.equal(requests[1].searchParams.get('cursor'), '111');
  assert.equal(latest.nextCursor, '1234');
  const floor = await api.listComments(track, { ...query, parentId: '45', cursor: '200' });
  assert.equal(requests[2].pathname, '/comment/floor');
  assert.equal(requests[2].searchParams.get('parentCommentId'), '45');
  assert.equal(requests[2].searchParams.get('time'), '200');
  assert.equal(floor.nextCursor, '12345');
});

test('writes only with the bound session, uses POST bodies, and requires confirmation', async () => {
  const calls = [];
  const fetch = async (input) => {
    calls.push(input);
    return { status: 200, body: { code: 200 } };
  };
  const anon = source(fetch);
  const post = { action: 'publish', content: '新评论' };
  await assert.rejects(anon.mutateComment(track, post), /auth-required/);
  assert.equal(calls.length, 0);
  const api = source(fetch, true);
  await api.mutateComment(track, post);
  await api.mutateComment(track, { ...post, replyToId: '99' });
  await api.mutateComment(track, { action: 'setLike', commentId: '45', liked: false });
  assert.deepEqual(
    calls.map((x) => JSON.parse(x.body).t),
    [1, 2, 0]
  );
  assert.equal(JSON.parse(calls[1].body).commentId, '99');
  assert.equal(JSON.parse(calls[2].body).cid, '45');
  for (const call of calls) {
    assert.equal(call.method, 'POST');
    assert.equal(new URL(call.url).search, '');
    assert.deepEqual(call.credential.allowedOrigins, [base]);
  }
  await assert.rejects(
    source(async () => ({ status: 200, body: {} }), true).mutateComment(track, post),
    /MUSIC_SOURCE_WRITE_FAILED/
  );
});

test('managed service restricts comment actions and forwards only song requests', async () => {
  const calls = [];
  const client = async (url, data) => {
    calls.push({ url, data });
    return { status: 200, body: { code: 200, secret: 'omitted' } };
  };
  const call = (route, data, signed = true) => {
    const req = Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []);
    req.method = data ? 'POST' : 'GET';
    req.headers = { 'content-type': 'application/json' };
    return songComments(
      req,
      new URL(route, base),
      signed ? { cookie: { MUSIC_U: 'fake' } } : {},
      client
    );
  };
  await call('/comment/new?type=0&id=73&sortType=3&cursor=99');
  assert.equal(calls[0].data.threadId, 'R_SO_4_73');
  assert.equal(calls[0].data.cursor, '99');
  const post = { id: '73', type: 0, t: 2, commentId: '12', content: '回复' };
  assert.equal((await call('/comment', post, false)).status, 401);
  assert.equal((await call('/comment', { ...post, t: 0 })).status, 400);
  assert.equal((await call('/comment', { ...post, content: ' ' })).status, 400);
  assert.equal((await call('/comment', { ...post, type: 2 })).status, 400);
  assert.deepEqual((await call('/comment', post)).body, { code: 200 });
  assert.equal(calls[1].data.commentId, '12');
  assert.equal(calls[1].data.content, '回复');
  await call('/comment/like', { type: 0, id: '73', t: 1, cid: '45' });
  assert.equal(calls[2].data.commentId, '45');
  assert.equal(calls.length, 3);
});
