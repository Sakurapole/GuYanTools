import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SharedPlaybackOutput } from './playback_output';

const harness = vi.hoisted(() => ({
  handle: vi.fn(),
  unhandle: vi.fn(),
  fromPartition: vi.fn(),
  view: vi.fn(),
}));
vi.mock('electron', () => ({
  session: { fromPartition: harness.fromPartition },
  WebContentsView: harness.view,
}));
const bytes = Buffer.from('RIFF1234WAVEfmt data');
const audio = {
  size: bytes.length,
  mime: 'audio/wav',
  check: vi.fn(),
  read: async (start: number, end: number) => bytes.subarray(start, end + 1),
};
const origin = 'https://platform-audio.invalid';
let route: (request: Request) => Promise<Response>;
let contents: EventEmitter & { close: ReturnType<typeof vi.fn> };
const send = (path: string, init?: RequestInit) => route(new Request(new URL(path, origin), init));
const command = async () => (await send('/next')).json();
const report = (event: object) => send('/event', { method: 'POST', body: JSON.stringify(event) });

beforeEach(() => {
  vi.clearAllMocks();
  harness.handle.mockImplementation((_scheme, fn) => {
    route = fn;
  });
  harness.fromPartition.mockReturnValue({
    protocol: { handle: harness.handle, unhandle: harness.unhandle },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  });
  contents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: vi.fn(),
    loadURL: vi.fn().mockResolvedValue(undefined),
    getOSProcessId: () => 555,
    setAudioMuted: vi.fn(),
    isDestroyed: () => false,
    close: vi.fn(),
  });
  harness.view.mockImplementation(function () {
    return { webContents: contents };
  });
});

describe('shared platform output transport', () => {
  it('uses one isolated endpoint, opaque streams, scoped range reads and seek generations', async () => {
    const output = new SharedPlaybackOutput();
    const a = vi.fn();
    const b = vi.fn();
    const first = output.start(audio, 0, a);
    const second = output.start(audio, 8, b);
    expect(harness.view).toHaveBeenCalledOnce();
    expect(harness.view).toHaveBeenCalledWith({
      webPreferences: expect.objectContaining({
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      }),
    });
    expect(output.processId).toBe(555);
    expect((await send('/')).headers.get('Content-Security-Policy')).toContain('default-src');
    expect((await send('https://outside.invalid/')).status).toBe(403);
    expect((await send('/audio/unknown')).status).toBe(403);
    const start = await command();
    const next = await command();
    expect(start).toEqual({ type: 'start', position: 0, epoch: 0, token: expect.any(String) });
    expect(next.token).not.toBe(start.token);
    const url = '/audio/' + start.token;
    const response = await send(url, { headers: { range: 'bytes=8-11' } });
    expect(await response.text()).toBe('WAVE');
    const waiting = command();
    first.seek(11);
    expect(await waiting).toMatchObject({ type: 'seek', epoch: 1, position: 11 });
    await report({ ...start, type: 'playing' });
    expect(a).not.toHaveBeenCalled();
    await report({ ...start, type: 'playing', epoch: 1 });
    expect(a).toHaveBeenCalledOnce();
    expect(b).not.toHaveBeenCalled();
    first.close();
    expect((await send(url)).status).toBe(403);
    expect(contents.close).not.toHaveBeenCalled();
    contents.emit('render-process-gone');
    expect(b).toHaveBeenCalledWith({ type: 'error', code: 'PLAYBACK_OUTPUT_LOST' });
    second.close();
    output.dispose();
    expect(contents.close).toHaveBeenCalledOnce();
    expect(harness.unhandle).toHaveBeenCalledWith('https');
  });
  it('runs the fixed platform script with a simulated audio element and never starts audible', async () => {
    const output = new SharedPlaybackOutput();
    const notify = vi.fn();
    const stream = output.start(audio, 7, notify);
    const elements: FakeAudio[] = [];
    const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
    const input = { connect: vi.fn(), disconnect: vi.fn() };
    const destination = {};
    class FakeAudioContext {
      destination = destination;
      createMediaElementSource() {
        return input;
      }
      createGain() {
        return gain;
      }
      async resume() {}
    }
    class FakeAudio extends EventTarget {
      src = '';
      muted = false;
      currentTime = 0;
      volume = 1;
      duration = 27;
      seekable = { length: 1, start: () => 0, end: () => 27 };
      async play() {
        if (this.muted || !this.volume) throw new Error('Chromium background media suspended');
        elements.push(this);
        this.dispatchEvent(new Event('playing'));
      }
      pause() {}
      removeAttribute() {}
      load() {}
    }
    const script = await (await send('/platform.js')).text();
    runInNewContext(script, {
      Audio: FakeAudio,
      AudioContext: FakeAudioContext,
      navigator: {},
      fetch: send,
      performance,
    });
    await vi.waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'playing', position: 7, duration: 27, seekable: true })
      )
    );
    expect(input.connect).toHaveBeenCalledExactlyOnceWith(gain);
    expect(gain.connect).toHaveBeenCalledExactlyOnceWith(destination);
    expect(gain.gain.value).toBe(0);
    expect(elements[0].src).toMatch(/^\/audio\/[\da-f-]+$/);
    stream.activate(0.65, false);
    await vi.waitFor(() => expect(gain.gain.value).toBe(0.65));
    stream.activate(0.65, true);
    await vi.waitFor(() => expect(gain.gain.value).toBe(0));
    expect(elements[0].muted).toBe(false);
    stream.activate(0.35, false);
    await vi.waitFor(() => expect(gain.gain.value).toBe(0.35));
    stream.close();
    await vi.waitFor(() => expect(input.disconnect).toHaveBeenCalledOnce());
    expect(gain.disconnect).toHaveBeenCalledOnce();
    expect(gain.gain.value).toBe(0);
    expect(output.processId).toBeUndefined();
  });
});
