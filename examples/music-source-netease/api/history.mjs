import recentSong from '@mf-creations/neteasecloudmusicapi/module/record_recent_song.js';
import recentPlaylist from '@mf-creations/neteasecloudmusicapi/module/record_recent_playlist.js';
import recentAlbum from '@mf-creations/neteasecloudmusicapi/module/record_recent_album.js';
import recentDj from '@mf-creations/neteasecloudmusicapi/module/record_recent_dj.js';
import recentVoice from '@mf-creations/neteasecloudmusicapi/module/record_recent_voice.js';
import recentVideo from '@mf-creations/neteasecloudmusicapi/module/record_recent_video.js';
import today from '@mf-creations/neteasecloudmusicapi/module/listen_data_today_song.js';
import year from '@mf-creations/neteasecloudmusicapi/module/listen_data_year_report.js';
import total from '@mf-creations/neteasecloudmusicapi/module/listen_data_total.js';
import report from '@mf-creations/neteasecloudmusicapi/module/listen_data_report.js';
import rank from '@mf-creations/neteasecloudmusicapi/module/listen_data_song_play_rank.js';
import realtime from '@mf-creations/neteasecloudmusicapi/module/listen_data_realtime_report.js';

const recent = new Map([
  ['/record/recent/song', recentSong],
  ['/record/recent/playlist', recentPlaylist],
  ['/record/recent/album', recentAlbum],
  ['/record/recent/dj', recentDj],
  ['/record/recent/voice', recentVoice],
  ['/record/recent/video', recentVideo],
]);
const fixed = new Map([
  ['/listen/data/today/song', today],
  ['/listen/data/year/report', year],
  ['/listen/data/total', total],
]);
const periods = new Map([
  ['/listen/data/report', report],
  ['/listen/data/realtime/report', realtime],
  ['/listen/data/song/play/rank', rank],
]);
const bad = { status: 400, body: { code: 400 } };

export function historyRequest({ pathname, searchParams: params }, auth, client) {
  if (!auth.cookie?.MUSIC_U) return { status: 401, body: { code: 401 } };
  if (recent.has(pathname)) {
    const raw = params.get('limit') ?? '100';
    if (
      params.size !== Number(params.has('limit')) ||
      !/^[1-9]\d{0,2}$/.test(raw) ||
      Number(raw) > 300
    )
      return bad;
    return recent.get(pathname)({ ...auth, limit: Number(raw) }, client);
  }
  if (fixed.has(pathname)) return params.size ? bad : fixed.get(pathname)(auth, client);
  const read = periods.get(pathname);
  if (!read) return { status: 404, body: { code: 404 } };
  const type = params.get('type');
  const endTime = params.get('endTime');
  if (
    params.size !== 1 + Number(endTime !== null) ||
    (!['week', 'month'].includes(type) && !(read === report && type === 'year')) ||
    (endTime !== null && (read === realtime || !/^\d{13}$/.test(endTime)))
  )
    return bad;
  return read({ ...auth, type, ...(endTime && { endTime: Number(endTime) }) }, client);
}
