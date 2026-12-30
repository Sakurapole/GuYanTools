import { randomUUID } from 'node:crypto';
import { session, WebContentsView } from 'electron';
import type { MusicAudioEngineMode } from '@/contracts/music';
import { audioResponse, type AuthorizedAudio } from './playback_source';

export type PlaybackSample =
  | {
      type: 'playing' | 'waiting' | 'time' | 'ended';
      position: number;
      duration?: number;
      seekable: boolean;
    }
  | {
      type: 'analysis';
      position: number;
      duration?: number;
      seekable: boolean;
      analysis: PlaybackAnalysisFrame;
    }
  | { type: 'device-change' }
  | { type: 'error'; code: 'PLAYBACK_OUTPUT_LOST' | 'PLAYBACK_DECODE_ERROR' };
export interface PlaybackAnalysisFrame {
  sampledAt: number;
  power: number;
  bands: {
    bass: number;
    lowMid: number;
    mid: number;
    vocal: number;
    treble: number;
  };
  spectrum?: Uint8Array;
}
export interface PlaybackStream {
  readonly engine?: MusicAudioEngineMode;
  activate(volume: number, muted: boolean): void;
  seek(position: number): void;
  close(): void;
  preloadNext?(audio: AuthorizedAudio): boolean;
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
const ANALYSIS_INTERVAL_MS = 50;
function emit(track, type) {
  if (tracks.get(track.token) !== track) return;
  const a = track.audio;
  const duration = Number.isFinite(a.duration) ? a.duration : undefined;
  const event = { token: track.token, epoch: track.epoch, type, position:a.currentTime, duration,
    seekable: !!duration && a.seekable.length === 1 && a.seekable.start(0) === 0 && a.seekable.end(0) >= duration };
  sending = sending.then(() => fetch("/event", {method:"POST", body:JSON.stringify(event)})).catch(shutdown);
}
function postAnalysis(track, analysis) {
  if (tracks.get(track.token) !== track || !track.analysisEnabled) return;
  const a = track.audio;
  const duration = Number.isFinite(a.duration) ? a.duration : undefined;
  const event = { token: track.token, epoch: track.epoch, type: "analysis", position: a.currentTime,
    duration, seekable: !!duration && a.seekable.length === 1 && a.seekable.start(0) === 0 && a.seekable.end(0) >= duration,
    analysis };
  // Analysis is a latest-value stream. It must never queue behind lifecycle events.
  void fetch("/event", {method:"POST", body:JSON.stringify(event)}).catch(() => {});
}
function readAnalysis(track) {
  if (tracks.get(track.token) !== track || !track.analyser || !track.analysisEnabled) return;
  const data = new Uint8Array(track.analyser.frequencyBinCount);
  track.analyser.getByteFrequencyData(data);
  const binHz = context.sampleRate / track.analyser.fftSize;
  const band = (minHz, maxHz) => {
    const start = Math.max(0, Math.floor(minHz / binHz));
    const end = Math.min(data.length - 1, Math.ceil(maxHz / binHz));
    if (end < start) return 0;
    let sum = 0;
    for (let index = start; index <= end; index += 1) sum += data[index];
    return Math.pow(sum / ((end - start + 1) * 255), 1.7);
  };
  const bass = band(20, 150);
  const lowMid = band(150, 400);
  const mid = band(400, 1200);
  const vocal = band(1000, 3500);
  const treble = band(3500, 12000);
  postAnalysis(track, { sampledAt: Date.now(), power: Math.pow((bass + lowMid) / 2, 1.2),
    bands: { bass, lowMid, mid, vocal, treble }, spectrum: Array.from(data) });
}
function startAnalysis(track) {
  if (track.analysisFrame || !track.analyser || typeof requestAnimationFrame !== "function") return;
  const tick = (now) => {
    if (tracks.get(track.token) !== track) return;
    if (track.analysisEnabled && now - track.lastAnalysis >= ANALYSIS_INTERVAL_MS) {
      track.lastAnalysis = now;
      readAnalysis(track);
    }
    track.analysisFrame = requestAnimationFrame(tick);
  };
  track.analysisFrame = requestAnimationFrame(tick);
}
function close(track) {
  tracks.delete(track.token);
  track.analysisEnabled = false;
  if (track.analysisFrame) cancelAnimationFrame(track.analysisFrame);
  track.gain.gain.value = 0;
  track.audio.pause();
  track.input.disconnect();
  track.analyser?.disconnect();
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
    const analyser = typeof context.createAnalyser === "function" ? context.createAnalyser() : null;
    if (analyser) {
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.78;
    }
    const gain = context.createGain();
    gain.gain.value = 0;
    if (analyser) {
      input.connect(analyser);
      analyser.connect(gain);
    } else input.connect(gain);
    gain.connect(context.destination);
    const item = {audio, input, analyser, gain, token:c.token, epoch:c.epoch, last:0, lastAnalysis:0,
      analysisEnabled:false, analysisFrame:0};
    tracks.set(c.token,item);
    startAnalysis(item);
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
    track.analysisEnabled = !c.muted && c.volume > 0;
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
      engine: 'chromium',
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
          case 'analysis': {
            const analysis = event.analysis;
            if (!analysis || typeof analysis.power !== 'number' || !analysis.bands) break;
            track.notify({
              ...event,
              analysis: {
                sampledAt: Number.isFinite(analysis.sampledAt) ? analysis.sampledAt : Date.now(),
                power: Math.max(0, Math.min(1, analysis.power)),
                bands: {
                  bass: Math.max(0, Math.min(1, Number(analysis.bands.bass) || 0)),
                  lowMid: Math.max(0, Math.min(1, Number(analysis.bands.lowMid) || 0)),
                  mid: Math.max(0, Math.min(1, Number(analysis.bands.mid) || 0)),
                  vocal: Math.max(0, Math.min(1, Number(analysis.bands.vocal) || 0)),
                  treble: Math.max(0, Math.min(1, Number(analysis.bands.treble) || 0)),
                },
                spectrum: Array.isArray(analysis.spectrum)
                  ? Uint8Array.from(analysis.spectrum.slice(0, 128), (value) =>
                      Math.max(0, Math.min(255, Number(value) || 0))
                    )
                  : undefined,
              },
            });
            break;
          }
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
