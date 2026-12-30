import weblog from '@mf-creations/neteasecloudmusicapi/module/weblog.js';
import config from '@mf-creations/neteasecloudmusicapi/util/config.json' with { type: 'json' };

// The packaged scrobble helper always sends BOTH startplay and playend.
// Keep the event timestamp in milliseconds separate from the listening duration in seconds.
export async function reportPlaybackLog({ id, sourceid, time, startedAt, cookie }, client) {
  if (!cookie?.MUSIC_U) return { status: 401, body: { code: 401 } };
  const starting = time === 0;
  const event = {
    action: starting ? 'startplay' : 'play',
    time: starting ? startedAt : Date.now(),
    json: {
      id,
      type: 'song',
      source: 'list',
      sourceId: sourceid,
      content: 'id=' + sourceid,
      mainsite: '1',
      mainsiteWeb: '1',
      ...(starting ? {} : { time, end: 'playend', download: 0, wifi: 0 }),
    },
  };
  const result = await weblog(
    {
      cookie: { os: 'osx', ...cookie },
      crypto: 'eapi',
      domain: config.APP_CONF.clDomian,
      data: { logs: JSON.stringify([event]) },
    },
    client
  );
  return {
    status: result.status,
    body: { code: result.body?.code ?? 502, startOnly: starting },
  };
}
