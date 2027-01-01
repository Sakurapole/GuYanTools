import { createServer } from 'node:http';
import { songComments } from './comments.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import cloudsearch from '@mf-creations/neteasecloudmusicapi/module/cloudsearch.js';
import songDetail from '@mf-creations/neteasecloudmusicapi/module/song_detail.js';
import songUrlV1 from '@mf-creations/neteasecloudmusicapi/module/song_url_v1.js';
import songDownloadUrlV1 from '@mf-creations/neteasecloudmusicapi/module/song_download_url_v1.js';
import registerAnonimous from '@mf-creations/neteasecloudmusicapi/module/register_anonimous.js';
import xeapiKeyUtil from '@mf-creations/neteasecloudmusicapi/util/xeapiKey.js';
import ncmUtil from '@mf-creations/neteasecloudmusicapi/util/index.js';
import loginQrKey from '@mf-creations/neteasecloudmusicapi/module/login_qr_key.js';
import loginQrCreate from '@mf-creations/neteasecloudmusicapi/module/login_qr_create.js';
import loginQrCheck from '@mf-creations/neteasecloudmusicapi/module/login_qr_check.js';
import loginStatus from '@mf-creations/neteasecloudmusicapi/module/login_status.js';
import logout from '@mf-creations/neteasecloudmusicapi/module/logout.js';
import relayPlayStateSubmit from '@mf-creations/neteasecloudmusicapi/module/relay_play_state_submit.js';
import { reportPlaybackLog } from './playback-log.mjs';
import scrobbleV1 from '@mf-creations/neteasecloudmusicapi/module/scrobble_v1.js';
import lyric from '@mf-creations/neteasecloudmusicapi/module/lyric.js';
import lyricNew from '@mf-creations/neteasecloudmusicapi/module/lyric_new.js';
import userAccount from '@mf-creations/neteasecloudmusicapi/module/user_account.js';
import userPlaylist from '@mf-creations/neteasecloudmusicapi/module/user_playlist.js';
import playlistDetail from '@mf-creations/neteasecloudmusicapi/module/playlist_detail.js';
import playlistTrackAll from '@mf-creations/neteasecloudmusicapi/module/playlist_track_all.js';
import likelist from '@mf-creations/neteasecloudmusicapi/module/likelist.js';
import like from '@mf-creations/neteasecloudmusicapi/module/like.js';
import playlistTracks from '@mf-creations/neteasecloudmusicapi/module/playlist_tracks.js';
import { historyRequest } from './history.mjs';
import userRecord from '@mf-creations/neteasecloudmusicapi/module/user_record.js';
import userCloud from '@mf-creations/neteasecloudmusicapi/module/user_cloud.js';
import recommendResource from '@mf-creations/neteasecloudmusicapi/module/recommend_resource.js';
import recommendSongs from '@mf-creations/neteasecloudmusicapi/module/recommend_songs.js';
import intelligence from '@mf-creations/neteasecloudmusicapi/module/playmode_intelligence_list.js';
import personalized from '@mf-creations/neteasecloudmusicapi/module/personalized.js';
import topPlaylist from '@mf-creations/neteasecloudmusicapi/module/top_playlist.js';
import albumSublist from '@mf-creations/neteasecloudmusicapi/module/album_sublist.js';
import albumNewest from '@mf-creations/neteasecloudmusicapi/module/album_newest.js';
import albumDetail from '@mf-creations/neteasecloudmusicapi/module/album.js';

const SET_COOKIE_ATTRIBUTES = new Set([
  'max-age',
  'expires',
  'path',
  'domain',
  'samesite',
  'secure',
  'httponly',
  'priority',
  'partitioned',
]);
const ANON_TOKEN_PATH = join(tmpdir(), 'anonymous_token');
const XEAPI_KEY_PATH = join(tmpdir(), 'xeapi_public_key');
const ALLOWED_AUDIO_LEVELS = new Set(['standard', 'exhigh', 'lossless', 'hires', 'jymaster']);

let xeapiKeyReady = false;
let xeapiInitPromise = null;

function parseRequestCookie(cookieHeader) {
  if (typeof cookieHeader !== 'string' || !cookieHeader.trim()) return null;
  const parsed = {};
  for (const segment of cookieHeader.split(';')) {
    const idx = segment.indexOf('=');
    if (idx <= 0) continue;
    const key = segment.slice(0, idx).trim();
    const value = segment.slice(idx + 1).trim();
    if (!key || !value || SET_COOKIE_ATTRIBUTES.has(key.toLowerCase())) continue;
    parsed[key] = value;
  }
  if (parsed.MUSIC_U) delete parsed.MUSIC_A;
  return Object.keys(parsed).length ? parsed : null;
}

function qualityRank(level, item) {
  const raw = typeof level === 'string' ? level.toLowerCase().trim() : '';
  if (['jymaster', 'hires', 'sky', 'jyeffect', 'vivid', 'dolby'].includes(raw)) return 4;
  if (raw === 'lossless') return 3;
  if (raw === 'exhigh') return 2;
  if (raw === 'standard' || raw === 'higher') return 1;
  const ext = typeof item?.type === 'string' ? item.type.toLowerCase().trim() : '';
  const br = Number(item?.br);
  if (ext === 'flac' || (Number.isFinite(br) && br >= 500_000)) {
    return Number.isFinite(br) && br >= 1_200_000 ? 4 : 3;
  }
  if (Number.isFinite(br) && br >= 256_000) return 2;
  return 0;
}

function isPlayableItem(item) {
  return Boolean(item && typeof item.url === 'string' && item.url.trim());
}

function isTrialItem(item) {
  return Boolean(item?.freeTrialInfo && item.freeTrialInfo !== 'null');
}

function isBetterAudioItem(candidate, current) {
  if (!isPlayableItem(candidate)) return false;
  if (!isPlayableItem(current)) return true;
  const candidateTrial = isTrialItem(candidate);
  const currentTrial = isTrialItem(current);
  if (currentTrial && !candidateTrial) return true;
  if (!currentTrial && candidateTrial) return false;
  const candidateRank = qualityRank(candidate.level, candidate);
  const currentRank = qualityRank(current.level, current);
  if (candidateRank !== currentRank) return candidateRank > currentRank;
  return Number(candidate.br || 0) > Number(current.br || 0);
}

async function readCachedXeapiKey() {
  try {
    const parsed = JSON.parse(await readFile(XEAPI_KEY_PATH, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function ensureXeapiKey() {
  if (xeapiKeyReady) return;
  if (xeapiInitPromise) return xeapiInitPromise;
  xeapiInitPromise = (async () => {
    const cached = await readCachedXeapiKey();
    if (!global.deviceId) {
      global.deviceId =
        typeof cached.deviceId === 'string' && cached.deviceId
          ? cached.deviceId
          : ncmUtil.generateDeviceId();
    }
    if (cached.sk && cached.publicKey && cached.deviceId === global.deviceId) {
      xeapiKeyReady = true;
      return;
    }
    const publicKey = await xeapiKeyUtil.getXeapiPublicKey(cached, global.deviceId);
    const payload = { ...publicKey, deviceId: global.deviceId };
    await writeFile(XEAPI_KEY_PATH, JSON.stringify(payload), 'utf8');
    xeapiKeyReady = true;
  })().finally(() => {
    xeapiInitPromise = null;
  });
  return xeapiInitPromise;
}

async function warmupXeapiAndAnon() {
  try {
    await ensureXeapiKey();
    const existingToken = (await readFile(ANON_TOKEN_PATH, 'utf8').catch(() => '')).trim();
    if (!existingToken && client) {
      const savedDeviceId = global.deviceId;
      try {
        const res = await registerAnonimous({}, client);
        const anonCookie = parseRequestCookie(res?.body?.cookie || '');
        if (anonCookie?.MUSIC_A) {
          await writeFile(ANON_TOKEN_PATH, anonCookie.MUSIC_A, 'utf8');
        }
      } finally {
        // Keep deviceId aligned with xeapi_public_key.
        global.deviceId = savedDeviceId;
      }
    }
  } catch {
    // Lazy retry happens on /song/url/v1 if offline during startup.
  }
}

// Bundle the catalog and provider playback handlers. The upstream HTTP client expects a token file.
async function loadClient() {
  await writeFile(ANON_TOKEN_PATH, '', { flag: 'wx' }).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  global.cnIp = ncmUtil.generateRandomChineseIP();
  const cached = await readCachedXeapiKey();
  global.deviceId =
    typeof cached.deviceId === 'string' && cached.deviceId
      ? cached.deviceId
      : ncmUtil.generateDeviceId();
  if (cached.sk && cached.publicKey && cached.deviceId === global.deviceId) {
    xeapiKeyReady = true;
  }
  return (await import('@mf-creations/neteasecloudmusicapi/util/request.js')).default;
}

const NETEASE_MIRROR_HOSTS = [
  'm801.music.126.net',
  'm701.music.126.net',
  'm802.music.126.net',
  'm702.music.126.net',
];

function hasPlayableAudioMagic(bytes) {
  if (!bytes || bytes.length < 4) return false;
  const tag = bytes.toString('latin1', 0, 4);
  if (tag === 'fLaC' || tag === 'OggS') return true;
  if (bytes.length >= 12 && tag === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE') {
    return true;
  }
  if (bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp') return true;
  if (tag.startsWith('ID3')) return true;
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return true;
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0) return true;
  return false;
}

async function probeAudioUrl(rawUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(rawUrl, {
      method: 'GET',
      headers: { range: 'bytes=0-63' },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (response.status >= 400) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, definite: true };
    }
    if (response.status !== 206 && response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, definite: true };
    }
    if (response.status === 200) {
      const contentLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(contentLength) && contentLength > 512 * 1024) {
        await response.body?.cancel().catch(() => {});
        return { ok: false, definite: true };
      }
    }
    const reader = response.body?.getReader();
    if (!reader) return { ok: false, definite: true };
    const chunks = [];
    let total = 0;
    try {
      while (total < 64) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(Buffer.from(value));
        total += value.byteLength;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    const sample = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    return hasPlayableAudioMagic(sample) ? { ok: true } : { ok: false, definite: true };
  } catch {
    return { ok: true, uncertain: true };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyOrRepairAudioItem(item) {
  if (!isPlayableItem(item)) return null;
  const primaryProbe = await probeAudioUrl(item.url);
  if (primaryProbe.ok) return item;
  let parsed;
  try {
    parsed = new URL(item.url);
  } catch {
    return null;
  }
  if (/^m[78]\d*\.music\.126\.net$/i.test(parsed.hostname)) {
    const currentHost = parsed.hostname.toLowerCase();
    for (const mirrorHost of NETEASE_MIRROR_HOSTS) {
      if (mirrorHost === currentHost) continue;
      const candidate = new URL(parsed.href);
      candidate.hostname = mirrorHost;
      const probe = await probeAudioUrl(candidate.href);
      if (probe.ok && !probe.uncertain) {
        return { ...item, url: candidate.href };
      }
    }
  }
  return null;
}

function withSingleAudioItem(result, item) {
  return {
    status: result?.status ?? 200,
    body: {
      ...(result?.body && typeof result.body === 'object' ? result.body : { code: 200 }),
      code: 200,
      data: item ? [item] : [{ code: 404, url: null }],
    },
  };
}

async function resolveSongUrlV1(id, level, authCookie) {
  const baseCookie = authCookie ? { ...authCookie } : {};
  const targetRank = qualityRank(level);
  const shouldProbeStream = Boolean(baseCookie.MUSIC_U && targetRank >= 3);
  let best = null;
  let bestItem = null;
  let primaryError = null;
  try {
    await ensureXeapiKey();
    const xeapiDeviceId = global.deviceId || baseCookie.deviceId || ncmUtil.generateDeviceId();
    const xeapiCookie = {
      ...baseCookie,
      deviceId: xeapiDeviceId,
      sDeviceId: xeapiDeviceId,
      os: 'android',
      appver: '9.5.61',
    };
    const primaryResult = await songUrlV1({ id, level, cookie: xeapiCookie }, client);
    const primaryCandidate = Array.isArray(primaryResult?.body?.data)
      ? primaryResult.body.data[0]
      : null;
    if (shouldProbeStream && isPlayableItem(primaryCandidate)) {
      const verified = await verifyOrRepairAudioItem(primaryCandidate);
      if (verified) {
        best = verified === primaryCandidate ? primaryResult : withSingleAudioItem(primaryResult, verified);
        bestItem = verified;
      }
    } else {
      best = primaryResult;
      bestItem = primaryCandidate;
    }
  } catch (error) {
    primaryError = error;
  }

  const satisfied =
    isPlayableItem(bestItem) &&
    !isTrialItem(bestItem) &&
    qualityRank(bestItem.level, bestItem) >= targetRank;

  // When authenticated and requesting lossless/Hi-Res (or if xeapi failed), try PC eapi and
  // download/url/v1 fallbacks if the primary Android xeapi call downgraded or failed.
  if (baseCookie.MUSIC_U && (!satisfied || !best)) {
    const pcDeviceId = baseCookie.deviceId || global.deviceId || ncmUtil.generateDeviceId();
    const pcCookie = {
      ...baseCookie,
      deviceId: pcDeviceId,
      sDeviceId: baseCookie.sDeviceId || pcDeviceId,
      os: 'pc',
      appver: '3.1.17.204416',
    };
    try {
      const eapiResult = await songUrlV1({ id, level, crypto: 'eapi', cookie: pcCookie }, client);
      const eapiCandidate = Array.isArray(eapiResult?.body?.data) ? eapiResult.body.data[0] : null;
      if (isBetterAudioItem(eapiCandidate, bestItem)) {
        const verified = shouldProbeStream
          ? await verifyOrRepairAudioItem(eapiCandidate)
          : eapiCandidate;
        if (verified) {
          best = verified === eapiCandidate ? eapiResult : withSingleAudioItem(eapiResult, verified);
          bestItem = verified;
        }
      }
    } catch {
      // Ignore eapi fallback failures (e.g. -460 risk control) and keep best candidate.
    }

    const stillUnsatisfied =
      !isPlayableItem(bestItem) ||
      isTrialItem(bestItem) ||
      qualityRank(bestItem.level, bestItem) < targetRank;

    if (stillUnsatisfied && targetRank >= 3) {
      try {
        const dlResult = await songDownloadUrlV1({ id, level, cookie: pcCookie }, client);
        const rawData = dlResult?.body?.data;
        const dlCandidate = Array.isArray(rawData) ? rawData[0] : rawData;
        if (isBetterAudioItem(dlCandidate, bestItem)) {
          const verified = shouldProbeStream
            ? await verifyOrRepairAudioItem(dlCandidate)
            : dlCandidate;
          if (verified) {
            best = withSingleAudioItem(dlResult, verified);
            bestItem = verified;
          }
        }
      } catch {
        // Ignore download endpoint failures and return the best player result.
      }
    }
  }

  if (best) return best;
  if (shouldProbeStream && !primaryError) {
    return { status: 200, body: { code: 200, data: [{ id: Number(id), code: 404, url: null }] } };
  }
  throw primaryError || new Error('song_url_v1 failed');
}

function parseBoundedInt(raw, fallback, min, max) {
  const value = raw === null || raw === '' ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return null;
  return value;
}

const managed = !!process.parentPort;
const port = managed ? 0 : Number(process.env.GUYAN_MUSIC_PORT || 27163);
let address;
let origin;
let client;

const server = createServer(async (request, response) => {
  const json = (status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  };
  if (request.headers.host !== address || request.headers.origin) return json(403, { code: 403 });
  try {
    const url = new URL(request.url, origin);
    if (url.origin !== origin) return json(403, { code: 403 });
    const { pathname, searchParams } = url;
    const commentWrite = pathname === '/comment' || pathname === '/comment/like';
    const write = commentWrite || pathname === '/like' || pathname === '/playlist/tracks';
    if (request.method !== (write ? 'POST' : 'GET')) return json(405, { code: 405 });
    if (pathname === '/health') {
      if (managed) response.setHeader('X-GuYan-Service', process.env.GUYANTOOLS_SERVICE_NONCE);
      return json(200, { code: 200 });
    }

    const authCookie = parseRequestCookie(request.headers.cookie);
    const auth = authCookie
      ? {
          cookie: {
            ...authCookie,
            deviceId: authCookie.deviceId || global.deviceId,
            sDeviceId: authCookie.sDeviceId || authCookie.deviceId || global.deviceId,
          },
        }
      : {};

    if (commentWrite || pathname === '/comment/new' || pathname === '/comment/floor') {
      const result = await songComments(request, url, auth, client);
      return json(result.status ?? 200, result.body);
    }
    const id = searchParams.get(pathname === '/song/detail' ? 'ids' : 'id');
    const uid = searchParams.get('uid');
    let result;
    if (write) {
      if (!authCookie?.MUSIC_U) return json(401, { code: 401 });
      const positiveId = (value) => /^[1-9]\d{0,18}$/.test(value ?? '');
      if (pathname === '/like') {
        const liked = searchParams.get('like');
        if (searchParams.size !== 2 || !positiveId(id) || !['true', 'false'].includes(liked))
          return json(400, { code: 400 });
        result = await like({ id, like: liked, ...auth }, client);
      } else {
        const pid = searchParams.get('pid');
        const tracks = searchParams.get('tracks');
        if (
          searchParams.size !== 3 ||
          searchParams.get('op') !== 'add' ||
          !positiveId(pid) ||
          !positiveId(tracks)
        )
          return json(400, { code: 400 });
        result = await playlistTracks({ pid, tracks, op: 'add', ...auth }, client);
      }
      // playlist_tracks wraps the upstream reply, which can include authentication headers.
      const code = result.body?.body?.code ?? result.body?.code;
      return json(result.status ?? 200, { code: Number.isInteger(code) ? code : 502 });
    }
    if (pathname === '/login/qr/key') {
      result = await loginQrKey({ ...auth }, client);
    } else if (pathname === '/login/qr/create') {
      const key = searchParams.get('key');
      if (!key || key.length > 256) return json(400, { code: 400 });
      result = await loginQrCreate({ key, qrimg: 'true', ...auth }, client);
    } else if (pathname === '/login/qr/check') {
      const key = searchParams.get('key');
      if (!key || key.length > 256) return json(400, { code: 400 });
      result = await loginQrCheck({ key, ...auth }, client);
    } else if (pathname === '/login/status') {
      result = await loginStatus({ ...auth }, client);
    } else if (pathname === '/user/account') {
      result = await userAccount({ ...auth }, client);
    } else if (pathname === '/logout') {
      result = await logout({ ...auth }, client);
    } else if (pathname === '/user/playlist') {
      if (!uid || !/^\d+$/.test(uid)) return json(400, { code: 400 });
      const limit = parseBoundedInt(searchParams.get('limit'), 50, 1, 100);
      const offset = parseBoundedInt(searchParams.get('offset'), 0, 0, 10000);
      if (limit === null || offset === null) return json(400, { code: 400 });
      result = await userPlaylist({ uid, limit, offset, ...auth }, client);
    } else if (pathname === '/playlist/detail') {
      if (!id || !/^\d+$/.test(id)) return json(400, { code: 400 });
      result = await playlistDetail({ id, ...auth }, client);
    } else if (pathname === '/playlist/track/all') {
      if (!id || !/^\d+$/.test(id)) return json(400, { code: 400 });
      const limit = parseBoundedInt(searchParams.get('limit'), 200, 1, 1000);
      const offset = parseBoundedInt(searchParams.get('offset'), 0, 0, 100000);
      if (limit === null || offset === null) return json(400, { code: 400 });
      result = await playlistTrackAll({ id, limit, offset, ...auth }, client);
    } else if (pathname === '/likelist') {
      if (!uid || !/^\d+$/.test(uid)) return json(400, { code: 400 });
      result = await likelist({ uid, ...auth }, client);
    } else if (pathname.startsWith('/record/recent/') || pathname.startsWith('/listen/data/')) {
      result = await historyRequest(url, auth, client);
    } else if (pathname === '/user/record') {
      if (!uid || !/^\d+$/.test(uid)) return json(400, { code: 400 });
      const type = parseBoundedInt(searchParams.get('type'), 1, 0, 1);
      if (type === null) return json(400, { code: 400 });
      result = await userRecord({ uid, type, ...auth }, client);
    } else if (pathname === '/user/cloud') {
      const limit = parseBoundedInt(searchParams.get('limit'), 100, 1, 200);
      const offset = parseBoundedInt(searchParams.get('offset'), 0, 0, 100000);
      if (limit === null || offset === null) return json(400, { code: 400 });
      result = await userCloud({ limit, offset, ...auth }, client);
    } else if (pathname === '/playmode/intelligence/list') {
      if (!authCookie?.MUSIC_U) return json(401, { code: 401 });
      const pid = searchParams.get('pid');
      const sid = searchParams.get('sid') ?? id;
      const count = parseBoundedInt(searchParams.get('count'), 20, 1, 30);
      if (count === null || ![id, pid, sid].every((value) => /^[1-9]\d{0,18}$/.test(value ?? '')))
        return json(400, { code: 400 });
      result = await intelligence({ id, pid, sid, count, ...auth }, client);
    } else if (pathname === '/recommend/resource') {
      result = await recommendResource({ ...auth }, client);
    } else if (pathname === '/recommend/songs') {
      result = await recommendSongs({ ...auth }, client);
    } else if (pathname === '/personalized') {
      const limit = parseBoundedInt(searchParams.get('limit'), 30, 1, 100);
      if (limit === null) return json(400, { code: 400 });
      result = await personalized({ limit, ...auth }, client);
    } else if (pathname === '/top/playlist') {
      const limit = parseBoundedInt(searchParams.get('limit'), 50, 1, 100);
      const offset = parseBoundedInt(searchParams.get('offset'), 0, 0, 10000);
      if (limit === null || offset === null) return json(400, { code: 400 });
      const cat = (searchParams.get('cat') ?? '全部').slice(0, 64);
      const order = searchParams.get('order') === 'new' ? 'new' : 'hot';
      result = await topPlaylist({ cat, order, limit, offset, ...auth }, client);
    } else if (pathname === '/album/sublist') {
      const limit = parseBoundedInt(searchParams.get('limit'), 30, 1, 100);
      const offset = parseBoundedInt(searchParams.get('offset'), 0, 0, 10000);
      if (limit === null || offset === null) return json(400, { code: 400 });
      result = await albumSublist({ limit, offset, ...auth }, client);
    } else if (pathname === '/album/newest') {
      result = await albumNewest({ ...auth }, client);
    } else if (pathname === '/album') {
      if (!id || !/^\d+$/.test(id)) return json(400, { code: 400 });
      result = await albumDetail({ id, ...auth }, client);
    } else if (pathname === '/relay/play/state/submit') {
      if (!id || !/^\d+$/.test(id)) return json(400, { code: 400 });
      result = await relayPlayStateSubmit(
        {
          id,
          sessionId: searchParams.get('sessionId') ?? undefined,
          progress: searchParams.get('progress') ?? undefined,
          playMode: searchParams.get('playMode') ?? undefined,
          type: searchParams.get('type') ?? undefined,
          ...auth,
        },
        client
      );
    } else if (pathname === '/scrobble') {
      if (!id || !/^\d+$/.test(id)) return json(400, { code: 400 });
      const rawSourceId = searchParams.get('sourceid');
      const sourceid = rawSourceId && /^\d+$/.test(rawSourceId) ? rawSourceId : id;
      const time = parseBoundedInt(searchParams.get('time'), 0, 0, 86400);
      if (time === null) return json(400, { code: 400 });
      const now = Date.now();
      const startedAt = parseBoundedInt(
        searchParams.get('startedAt'),
        now,
        1,
        Number.MAX_SAFE_INTEGER
      );
      if (startedAt === null) return json(400, { code: 400 });
      result = await reportPlaybackLog({ id, sourceid, time, startedAt, ...auth }, client);
    } else if (pathname === '/scrobble/v1') {
      if (!id || !/^\d+$/.test(id)) return json(400, { code: 400 });
      const rawSourceId = searchParams.get('sourceid');
      const sourceid = rawSourceId && /^\d+$/.test(rawSourceId) ? rawSourceId : id;
      const time = parseBoundedInt(searchParams.get('time'), null, 1, 86400);
      const total = parseBoundedInt(searchParams.get('total'), time, 1, 86400);
      if (time === null || total === null) return json(400, { code: 400 });
      const level = searchParams.get('level');
      const safeLevel = ALLOWED_AUDIO_LEVELS.has(level) ? level : 'exhigh';
      const bitrate = parseBoundedInt(searchParams.get('bitrate'), 320, 64, 9999);
      if (bitrate === null) return json(400, { code: 400 });
      const name = (searchParams.get('name') ?? '').slice(0, 256);
      const artist = (searchParams.get('artist') ?? '').slice(0, 256);
      result = await scrobbleV1(
        { id, sourceid, time, total, name, artist, level: safeLevel, bitrate, ...auth },
        client
      );
    }

    if (result) {
      json(result.status ?? 200, result.body);
      return;
    }

    if (pathname === '/cloudsearch') {
      const keywords = (searchParams.get('keywords') ?? '').trim();
      const limit = parseBoundedInt(searchParams.get('limit'), 30, 1, 100);
      const offset = parseBoundedInt(searchParams.get('offset'), 0, 0, Number.MAX_SAFE_INTEGER);
      if (!keywords || keywords.length > 512 || limit === null || offset === null)
        return json(400, { code: 400 });
      result = await cloudsearch({ keywords, limit, offset, type: 1, ...auth }, client);
    } else if (pathname === '/song/detail') {
      if (!/^\d{1,19}(,\d{1,19}){0,29}$/.test(id ?? '')) return json(400, { code: 400 });
      result = await songDetail({ ids: id, ...auth }, client);
    } else if (!id || !/^\d+$/.test(id)) {
      return json(400, { code: 400 });
    } else if (pathname === '/lyric/new') {
      result = await lyricNew({ id, ...auth }, client);
    } else if (pathname === '/lyric') {
      result = await lyric({ id, ...auth }, client);
    } else if (pathname === '/song/url/v1') {
      const level = searchParams.get('level');
      if (!ALLOWED_AUDIO_LEVELS.has(level)) return json(400, { code: 400 });
      // Deliberately omit `unblock`. The provider decides whether this account may play the song.
      result = await resolveSongUrlV1(id, level, authCookie);
    } else {
      return json(404, { code: 404 });
    }
    json(result.status ?? 200, result.body);
  } catch (error) {
    if (response.headersSent) return response.destroy();
    const code = [401, 403, 404, 429].includes(error?.status) ? error.status : 502;
    json(code, { code });
  }
});

async function start() {
  client = await loadClient();
  server.listen(port, '127.0.0.1', () => {
    const bound = server.address();
    address = '127.0.0.1:' + bound.port;
    origin = 'http://' + address;
    if (managed) process.parentPort.postMessage({ port: bound.port });
    else console.log('GuYanTools music API listening at ' + origin);
    void warmupXeapiAndAnon();
  });
}

start().catch(() => {
  console.error('Music service initialization failed');
  process.exitCode = 1;
});
