import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createQqServer, metadataFetch } from './server.mjs';

const secret = 'a'.repeat(64);
const keyCookie = 'qqmusic_local_key=' + secret;
const sessionCookie = keyCookie + '; qqmusic_session=sealed-token';

async function start(t, upstream, commentClient) {
  const server = createQqServer({ nonce: 'test-nonce', upstream, commentClient });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { address, port } = server.address();
  assert.equal(address, '127.0.0.1');
  return (path, options) => fetch('http://127.0.0.1:' + port + path, options);
}

test('restricts cloud and personalized feeds to the caller session with bounded seeds', async (t) => {
  const seen = [];
  const call = await start(t, async (request, options) => {
    assert.equal(request.headers.get('x-qq-session'), 'sealed-token');
    assert.equal(options.QQ_SESSION_SECRET, secret);
    seen.push(new URL(request.url).pathname);
    return Response.json({ code: 200, songs: [] });
  });
  const auth = { headers: { cookie: sessionCookie } };
  for (const path of [
    '/user/cloud',
    '/user/daily-songs',
    '/recommend/feed',
    '/recommend/autoplay?songids=21,32&limit=30',
  ]) {
    assert.equal((await call(path)).status, 401);
    assert.equal((await call(path, auth)).status, 200);
  }
  for (const args of [
    'songids=bad',
    'songids=1,2,3,4,5,6',
    'songids=1&limit=51',
    'songids=1&songids=2',
  ]) {
    assert.equal((await call('/recommend/autoplay?' + args, auth)).status, 400);
  }
  assert.equal(seen.length, 4);
});

test('history reads require the source session and reject user IDs and invalid ranges', async (t) => {
  const call = await start(t, async (request) => {
    assert.equal(request.headers.get('x-qq-session'), 'sealed-token');
    return Response.json({ code: 200, items: [] });
  });
  const auth = { headers: { cookie: sessionCookie } };
  for (const route of ['/user/listening-rank', '/user/listening-report']) {
    assert.equal((await call(route + '?range=week')).status, 401);
    assert.equal((await call(route + '?range=week&uin=1', auth)).status, 400);
    assert.equal((await call(route + '?range=total', auth)).status, 400);
    for (const range of ['day', 'week', 'month', 'year'])
      assert.equal((await call(route + '?range=' + range, auth)).status, 200);
  }
  assert.equal((await call('/user/recent-plays?type=album', auth)).status, 200);
  assert.equal((await call('/user/recent-plays?type=unknown', auth)).status, 400);
});

test('forwards anonymous comment reads with bounded pagination only', async (t) => {
  const seen = [];
  const call = await start(
    t,
    async (request) => {
      assert.equal(request.headers.has('x-qq-session'), false);
      seen.push(new URL(request.url).pathname);
      return Response.json({ code: 200, comments: [] });
    },
    {
      async execute({ param, method }) {
        assert.equal(method, 'GetNewCommentList');
        assert.equal(param.LastCommentSeqNo, '1234567890123456789');
        assert.equal(param.PageNum, 1);
        return {
          CommentList: {
            HasMore: 1,
            Comments: [
              {
                CmId: 'id',
                Content: '新评论',
                SeqNo: '1234567890123456788',
                EncryptUin: 'private',
              },
            ],
          },
        };
      },
    }
  );
  assert.equal(
    (await call('/comment/hot?id=37&limit=20&offset=20', { headers: { cookie: sessionCookie } }))
      .status,
    200
  );
  const second = await call('/comment/new?id=37&offset=20&limit=20&cursor=1234567890123456789');
  assert.deepEqual(await second.json(), {
    code: 200,
    more: true,
    comments: [{ id: 'id', content: '新评论' }],
    nextCursor: '1234567890123456788',
  });
  assert.equal((await call('/comment/new?id=37&offset=20')).status, 400);
  assert.equal((await call('/comment/new?id=37&cursor=wrong')).status, 400);
  assert.equal((await call('/comment/hot?id=Qq123')).status, 400);
  assert.equal((await call('/comment/hot?id=37&limit=51')).status, 400);
  assert.equal((await call('/comment/new?id=37&offset=-1')).status, 400);
  assert.equal((await call('/comment/new?id=37&cookie=x')).status, 400);
  assert.equal((await call('/comment/like', { method: 'POST' })).status, 405);
  assert.deepEqual(seen, ['/comment/hot']);
});

test('the service advertises its nonce only on health and blocks other operations', async (t) => {
  const call = await start(t, () => assert.fail('Unexpected upstream request'));
  const health = await call('/health');
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('x-guyan-service'), 'test-nonce');
  assert.equal((await call('/user/song/like')).status, 404);
  assert.equal((await call('/search', { method: 'POST' })).status, 405);
  assert.equal((await call('/search?cookie=token')).status, 400);
  assert.equal((await call('/search?keyword=a&keyword=b')).status, 400);
  assert.equal((await call('/search', { headers: { origin: 'https://example.org' } })).status, 403);
  assert.equal((await call('/login/qr/check?key=abc')).status, 401);
  assert.equal((await call('/user/cloud', { headers: { cookie: keyCookie } })).status, 401);
  assert.equal((await call('/getMusicPlay?songmid=abc')).status, 401);
  assert.equal((await call('/getSongInfo?songmid=..')).status, 400);
});

test('only authenticated single-song POST writes reach the expected account routes', async (t) => {
  const seen = [];
  const call = await start(t, async (request, env) => {
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.get('x-qq-session'), 'sealed-token');
    assert.equal(env.QQ_SESSION_SECRET, secret);
    seen.push(await request.json());
    return Response.json({ code: 200, changed: true });
  });
  const write = (path, data, cookie = sessionCookie) =>
    call(path, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  const like = { song: { id: 37, mid: 'Qq123', type: 0 }, liked: true };
  const add = { tid: 42, op: 'add', songs: [{ id: 37, type: 0 }] };
  assert.equal((await write('/user/song/like', like, keyCookie)).status, 401);
  assert.equal((await write('/user/song/like', { ...like, liked: 1 })).status, 400);
  assert.equal((await write('/user/playlist/tracks', { ...add, op: 'del' })).status, 400);
  assert.equal((await write('/user/song/like', like)).status, 200);
  assert.equal((await write('/user/playlist/tracks', add)).status, 200);
  assert.deepEqual(seen, [like, add]);
});

test('anonymous search and the legacy catalog paths use the upstream contract', async (t) => {
  const calls = [];
  const call = await start(t, (request, env) => {
    assert.equal(env.QQ_SESSION_SECRET, undefined);
    assert.equal(request.headers.has('x-qq-session'), false);
    const url = new URL(request.url);
    calls.push(url.pathname + url.search);
    return Response.json({ code: 200, items: [], more: false });
  });
  const response = await call('/search?keyword=test&limit=10');
  assert.equal(response.headers.get('x-guyan-service'), null);
  assert.deepEqual(await response.json(), { code: 200, items: [], more: false });
  await call('/getSongInfo?songmid=abc&songid=123');
  await call('/getSongListDetail?disstid=987');
  assert.deepEqual(calls, [
    '/search?keyword=test&limit=10',
    '/getSongInfo/abc/123',
    '/getSongListDetail/987',
  ]);
});

test('QR flow binds the session to the supplied key and never echoes the key', async (t) => {
  const call = await start(t, (request, env) => {
    assert.equal(request.headers.has('cookie'), false);
    assert.equal(request.headers.has('x-qq-session'), false);
    if (env.QQ_SESSION_SECRET !== secret) return Response.json({ code: 800 });
    const url = new URL(request.url);
    if (url.pathname.endsWith('/key'))
      return Response.json({ code: 200, data: { unikey: 'challenge' } });
    return Response.json(
      { code: 803, cookie: 'qqmusic_session=sealed-token', extra: secret },
      { headers: { 'set-cookie': 'qqmusic_session=sealed-token' } }
    );
  });
  const options = { headers: { cookie: keyCookie } };
  const key = await (await call('/login/qr/key', options)).json();
  const path = '/login/qr/check?key=' + key.data.unikey;
  const other = await call(path, { headers: { cookie: 'qqmusic_local_key=' + 'b'.repeat(64) } });
  assert.deepEqual(await other.json(), { code: 800 });
  const success = await call(path, options);
  assert.equal(success.headers.get('set-cookie'), null);
  assert.deepEqual(await success.json(), { code: 803, cookie: 'qqmusic_session=sealed-token' });
});

test('account credentials reach only the upstream session header', async (t) => {
  const call = await start(t, (request, env) => {
    assert.equal(env.QQ_SESSION_SECRET, secret);
    assert.equal(request.headers.get('x-qq-session'), 'sealed-token');
    assert.equal(request.headers.has('cookie'), false);
    return Response.json({ code: 200, songs: [], cookie: 'private' });
  });
  for (const headers of [
    { cookie: sessionCookie },
    { cookie: keyCookie, authorization: 'Bearer sealed-token' },
  ]) {
    const response = await call('/user/liked-songs', { headers });
    assert.deepEqual(await response.json(), { code: 200, songs: [] });
  }
});

test('playback accepts only the requested granted audio or preview', async (t) => {
  const full = {
    url: 'https://dl.stream.qqmusic.qq.com/M500abc.mp3?vkey=test',
    error: false,
    source: { kind: 'full', cdn: 'response-sip' },
  };
  const preview = { ...full, preview: true, source: { kind: 'preview', cdn: 'response-sip' } };
  const entries = {
    full,
    preview,
    missing: { url: '', error: 'Unavailable' },
    unknown: { ...full, source: { kind: 'unknown', cdn: 'response-sip' } },
    unverified: { ...full, source: { kind: 'full', cdn: 'unverified-default' } },
    external: { ...full, url: 'https://example.org/a.mp3' },
    video: { ...full, url: 'https://dl.stream.qqmusic.qq.com/a.mp4' },
  };
  const call = await start(t, () => Response.json({ data: { playUrl: entries } }));
  for (const [mid, entry] of Object.entries(entries)) {
    const response = await call('/getMusicPlay?songmid=' + mid, {
      headers: { cookie: sessionCookie },
    });
    const { data } = await response.json();
    assert.deepEqual(Object.keys(data.playUrl), [mid]);
    assert.equal(data.playUrl[mid].url, ['full', 'preview'].includes(mid) ? entry.url : '');
  }
});

test('the metadata transport prevents CDN requests and Range probes', () => {
  const fetcher = metadataFetch(() => assert.fail('Unexpected media request'));
  assert.throws(() => fetcher('https://dl.stream.qqmusic.qq.com/a.mp3'), /Media fetch blocked/);
  assert.throws(
    () => fetcher('https://example.org/a', { headers: { Range: 'bytes=0-10' } }),
    /Media fetch blocked/
  );
});

test('recent plays report validates session and parameters and forwards to reportRecent', async (t) => {
  const calls = [];
  const call = await start(
    t,
    () => assert.fail('Unexpected upstream request')
  );
  assert.equal((await call('/user/recent-plays/report?songmid=abc')).status, 401);
  assert.equal(
    (await call('/user/recent-plays/report?songmid=../bad', { headers: { cookie: sessionCookie } })).status,
    400
  );
  assert.equal(
    (await call('/user/recent-plays/report?songmid=abc&songid=notnum', { headers: { cookie: sessionCookie } })).status,
    400
  );
  assert.equal(
    (await call('/user/recent-plays/report?songmid=abc&listenCnt=0', { headers: { cookie: sessionCookie } })).status,
    400
  );

  const server = createQqServer({
    nonce: 'test-nonce',
    upstream: () => assert.fail('Unexpected upstream request'),
    reportRecent: async (input) => {
      calls.push(input);
      return { status: 200, body: { code: 200 } };
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address();
  const ok = await fetch(
    `http://127.0.0.1:${port}/user/recent-plays/report?songmid=Qq123&songid=37&lastTime=1700000000&listenCnt=1`,
    { headers: { cookie: sessionCookie } }
  );
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { code: 200 });
  assert.deepEqual(calls, [
    {
      secret,
      token: 'sealed-token',
      songmid: 'Qq123',
      songid: '37',
      lastTime: 1700000000,
      listenCnt: 1,
    },
  ]);
});
