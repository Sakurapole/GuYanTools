import commentNew from '@mf-creations/neteasecloudmusicapi/module/comment_new.js';
import commentFloor from '@mf-creations/neteasecloudmusicapi/module/comment_floor.js';
import comment from '@mf-creations/neteasecloudmusicapi/module/comment.js';
import commentLike from '@mf-creations/neteasecloudmusicapi/module/comment_like.js';

const positive = (value) => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value);
const bad = { status: 400, body: { code: 400 } };

async function readBody(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') return;
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4096) return;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return;
  }
}

export async function songComments(request, url, auth, client) {
  const params = url.searchParams;
  if (request.method === 'GET') {
    const id = params.get('id');
    const floor = url.pathname === '/comment/floor';
    const size = Number(params.get(floor ? 'limit' : 'pageSize') ?? 20);
    if (
      !positive(id) ||
      params.get('type') !== '0' ||
      !Number.isInteger(size) ||
      size < 1 ||
      size > 50
    )
      return bad;
    if (floor) {
      const parentCommentId = params.get('parentCommentId');
      const time = params.get('time') ?? '-1';
      if (!positive(parentCommentId) || (time !== '-1' && !positive(time))) return bad;
      return commentFloor({ type: 0, id, parentCommentId, time, limit: size, ...auth }, client);
    }
    const pageNo = Number(params.get('pageNo') ?? 1);
    const sortType = Number(params.get('sortType'));
    const cursor = params.get('cursor') ?? '0';
    if (
      !Number.isSafeInteger(pageNo) ||
      pageNo < 1 ||
      ![2, 3].includes(sortType) ||
      cursor.length > 256
    )
      return bad;
    return commentNew({ type: 0, id, pageNo, pageSize: size, sortType, cursor, ...auth }, client);
  }

  if (!auth.cookie?.MUSIC_U) return { status: 401, body: { code: 401 } };
  if (params.size) return bad;
  const body = await readBody(request);
  if (!positive(body?.id) || body.type !== 0) return bad;
  const { id, t, content, cid, commentId } = body;
  let result;
  if (url.pathname === '/comment/like') {
    if (!positive(cid) || ![0, 1].includes(t)) return bad;
    result = await commentLike({ id, type: 0, t, cid, ...auth }, client);
  } else {
    if (
      ![1, 2].includes(t) ||
      (t === 2 && !positive(commentId)) ||
      typeof content !== 'string' ||
      !content.trim() ||
      content.length > 500
    )
      return bad;
    result = await comment({ id, type: 0, t, commentId, content: content.trim(), ...auth }, client);
  }
  // Do not echo account headers or the submitted text from a write response.
  const code = result.body?.code;
  return { status: result.status ?? 200, body: { code: Number.isInteger(code) ? code : 502 } };
}
