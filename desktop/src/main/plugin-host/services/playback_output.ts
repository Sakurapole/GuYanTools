import { randomUUID } from 'node:crypto';
import { session, WebContentsView } from 'electron';
import { audioResponse, type AuthorizedAudio } from './playback_source';

export type PlaybackSample =
  | {
      type: 'playing' | 'waiting' | 'time' | 'ended';
      position: number;
      duration?: number;
      seekable: boolean;
    }
  | { type: 'device-change' }
  | { type: 'error'; code: 'PLAYBACK_OUTPUT_LOST' | 'PLAYBACK_DECODE_ERROR' };
export interface PlaybackStream {
  activate(volume: number, muted: boolean): void;
  seek(position: number): void;
  close(): void;
}
export interface PlaybackOutput {
  start(
    audio: AuthorizedAudio,
    position: number,
    notify: (sample: PlaybackSample) => void
  ): PlaybackStream;
  dispose(): void;
  readonly processId?: number;
}

type Command =
  | { type: 'start' | 'seek'; token: string; position: number; epoch: number }
  | { type: 'activate'; token: string; volume: number; muted: boolean }
  | { type: 'close'; token: string };

type Track = {
  audio: AuthorizedAudio;
  controller: AbortController;
  epoch: number;
  notify: (sample: PlaybackSample) => void;
};

const ORIGIN = 'https://platform-audio.invalid';
// Static platform code, never assembled from IPC input. Only opaque stream tokens
// cross this boundary; the isolated session intercepts all HTTPS requests.
const SCRIPT = `
const tracks = new Map();
const context = new AudioContext();
let sending = Promise.resolve();
function emit(track, type) {
  if (tracks.get(track.token) !== track) return;
  const a = track.audio;
  const duration = Number.isFinite(a.duration) ? a.duration : undefined;
  const event = { token: track.token, epoch: track.epoch, type, position:a.currentTime, duration,
    seekable: !!duration && a.seekable.length === 1 && a.seekable.start(0) === 0 && a.seekable.end(0) >= duration };
  sending = sending.then(() => fetch("/event", {method:"POST", body:JSON.stringify(event)})).catch(shutdown);
}
function close(track) {
  tracks.delete(track.token);
  track.gain.gain.value = 0;
  track.audio.pause();
  track.input.disconnect();
  track.gain.disconnect();
  track.audio.removeAttribute("src");
  track.audio.load();
}
function shutdown() { for (const track of tracks.values()) close(track); }
function command(c) {
  const track = tracks.get(c.token);
  if (c.type === "start") {
    const audio = new Audio();
    // Chromium can suspend muted background elements before the first playing event.
    // Keep the element running, but connect it only through a silent gain until focus.
    const input = context.createMediaElementSource(audio);
    const gain = context.createGain();
    gain.gain.value = 0;
    input.connect(gain);
    gain.connect(context.destination);
    const item = {audio, input, gain, token:c.token, epoch:c.epoch, last:0};
    tracks.set(c.token,item);
    for (const name of ["playing","waiting","ended","error"]) audio.addEventListener(name, () => emit(item,name));
    audio.onseeked = () => emit(item,"time");
    audio.ontimeupdate = () => {
      if (performance.now() - item.last >= 2000) {
        item.last = performance.now();
        emit(item,"time");
      }
    };
    audio.src = "/audio/"+c.token;
    audio.currentTime = c.position;
    context.resume().then(() => {
      if (tracks.get(c.token) === item) return audio.play();
    }).catch(() => emit(item,"error"));
  } else if (track && c.type === "activate") {
    track.gain.gain.value = c.muted ? 0 : c.volume;
  } else if (track && c.type === "seek") {
    track.epoch = c.epoch;
    track.audio.currentTime = c.position;
  } else if (track && c.type === "close") close(track);
}
navigator.mediaDevices?.addEventListener("devicechange", () => {
  for (const item of tracks.values()) emit(item,"device-change");
});
async function receive() {
  while (true) {
    const response = await fetch("/next", {cache:"no-store"});
    if (response.status !== 200) break;
    command(await response.json());
  }
}
receive().finally(shutdown).catch(() => {});
`;

/** One platform endpoint for all principals. No plugin preload, UI or page lifecycle. */
export class SharedPlaybackOutput implements PlaybackOutput {
  private view?: WebContentsView;
  private readonly tracks = new Map<string, Track>();
  private readonly commands: Command[] = [];
  private waiting?: (response: Response) => void;
  private partition?: Electron.Session;

  get processId() {
    return this.view?.webContents.getOSProcessId();
  }

  start(audio: AuthorizedAudio, position: number, notify: Track['notify']): PlaybackStream {
    this.ensureEndpoint();
    const token = randomUUID();
    const track: Track = { audio, controller: new AbortController(), epoch: 0, notify };
    this.tracks.set(token, track);
    this.send({ type: 'start', token, position, epoch: 0 });
    return {
      activate: (volume, muted) => this.send({ type: 'activate', token, volume, muted }),
      seek: (position) => this.send({ type: 'seek', token, position, epoch: ++track.epoch }),
      close: () => {
        if (!this.tracks.delete(token)) return;
        track.controller.abort();
        if (!this.tracks.size) this.dispose();
        else this.send({ type: 'close', token });
      },
    };
  }

  private ensureEndpoint() {
    if (this.view) return;
    const isolated = (this.partition ??= session.fromPartition('platform-audio-' + randomUUID(), {
      cache: false,
    }));
    isolated.setPermissionCheckHandler(() => false);
    isolated.setPermissionRequestHandler((_sender, _permission, reply) => reply(false));
    const view = (this.view = new WebContentsView({
      webPreferences: {
        session: isolated,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
        webSecurity: true,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    }));
    const contents = view.webContents;
    const lost = () => {
      if (this.view === view) this.disconnect();
    };
    try {
      isolated.protocol.handle('https', (request) =>
        this.view === view ? this.route(request) : new Response(null, { status: 410 })
      );
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.on('will-navigate', (event) => event.preventDefault());
      contents.once('destroyed', lost);
      contents.once('render-process-gone', lost);
      contents.once('unresponsive', lost);
      void contents.loadURL(ORIGIN + '/').catch(lost);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private send(command: Command) {
    if (this.waiting) {
      const reply = this.waiting;
      this.waiting = undefined;
      reply(Response.json(command));
    } else if (this.commands.length < 64) this.commands.push(command);
    else {
      const view = this.view;
      queueMicrotask(() => {
        if (this.view === view) this.disconnect();
      });
    }
  }

  private async route(request: Request): Promise<Response> {
    const { origin, pathname } = new URL(request.url);
    const denied = () => new Response(null, { status: 403 });
    if (origin !== ORIGIN) return denied();
    if (request.method === 'POST' && pathname === '/event') {
      const event = (await request.json()) as PlaybackSample & { token: string; epoch: number };
      const track = this.tracks.get(event.token);
      if (track && event.epoch === track.epoch) {
        switch (event.type) {
          case 'error':
            track.notify({ type: 'error', code: 'PLAYBACK_DECODE_ERROR' });
            break;
          case 'device-change':
          case 'waiting':
          case 'time':
          case 'playing':
          case 'ended':
            track.notify(event);
            break;
        }
      }
      return new Response(null, { status: 204 });
    }
    if (request.method !== 'GET') return denied();
    if (pathname === '/')
      return new Response('<!doctype html><script src=/platform.js></script>', {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "default-src 'none'; script-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        },
      });
    if (pathname === '/platform.js')
      return new Response(SCRIPT, { headers: { 'Content-Type': 'application/javascript' } });
    if (pathname === '/next') {
      const command = this.commands.shift();
      if (command) return Response.json(command);
      if (this.waiting) return denied();
      return new Promise<Response>((resolve) => {
        this.waiting = resolve;
      });
    }
    if (pathname.startsWith('/audio/')) {
      const track = this.tracks.get(pathname.slice(7));
      if (track) {
        try {
          return audioResponse(track.audio, request, track.controller.signal);
        } catch {
          return denied();
        }
      }
    }
    return denied();
  }

  private disconnect() {
    const tracks = [...this.tracks.values()];
    this.dispose();
    for (const track of tracks) track.notify({ type: 'error', code: 'PLAYBACK_OUTPUT_LOST' });
  }
  dispose() {
    const view = this.view;
    this.view = undefined;
    for (const track of this.tracks.values()) track.controller.abort();
    this.tracks.clear();
    this.commands.length = 0;
    this.waiting?.(new Response(null, { status: 410 }));
    this.waiting = undefined;
    if (view) {
      if (!view.webContents.isDestroyed()) {
        view.webContents.setAudioMuted(true);
        view.webContents.close();
      }
      this.partition!.protocol.unhandle('https');
    }
  }
}
