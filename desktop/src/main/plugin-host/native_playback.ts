import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';

export interface PlaybackState {
  title: string;
  artist: string;
  positionMs: number;
  playing: boolean;
  track?: {
    sourceAppId: string;
    album: string;
    durationMs: number;
    rateMilli: number;
    mediaType: string;
  };
}

type Listener = (state: PlaybackState | null, artwork?: string | null) => void;

// Windows PowerShell 5 exposes WinRT without an additional native dependency. The
// script is fixed. stdin carries only ticks, so closing the host also ends the loop.
const MEDIA_READER = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and $_.GetGenericArguments().Length -eq 1
} | Select-Object -First 1
function Await-Result($operation, $resultType) {
  $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
  if (-not $task.Wait(2500)) { throw 'Media query timed out' }
  $task.Result
}
function Select-Session($manager) {
  $current = $manager.GetCurrentSession()
  $best = $current
  $score = 0
  foreach ($candidate in $manager.GetSessions()) {
    try {
      $p = $candidate.GetPlaybackInfo()
      if ([string]$p.PlaybackStatus -ne 'Playing') { continue }
      $rank = switch ([string]$p.PlaybackType) { 'Music' { 6 } 'Video' { 2 } default { 4 } }
      if ($current -and $candidate.SourceAppUserModelId -eq $current.SourceAppUserModelId) { $rank++ }
      if ($rank -gt $score) { $best = $candidate; $score = $rank }
    } catch { continue }
  }
  return $best
}
function Get-Cover($thumbnail) {
  if ($null -eq $thumbnail) { return $null }
  $stream = $null
  $reader = $null
  try {
    $streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime]
    $stream = Await-Result ($thumbnail.OpenReadAsync()) $streamType
    $asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Length -eq 1
    } | Select-Object -First 1
    $reader = $asStream.Invoke($null, @($stream))
    if ($reader.Length -lt 1 -or $reader.Length -gt 393216) { return $null }
    $data = [byte[]]::new($reader.Length)
    $pos = 0
    while ($pos -lt $data.Length) {
      $n = $reader.Read($data, $pos, $data.Length - $pos)
      if ($n -eq 0) { return $null }
      $pos += $n
    }
    return [Convert]::ToBase64String($data)
  } catch { return $null }
  finally {
    if ($reader) { $reader.Dispose() }
  }
}
$manager = Await-Result ($managerType::RequestAsync()) $managerType
$lastTrack = $null
while ($null -ne [Console]::ReadLine()) {
  try {
    $session = Select-Session $manager
    if ($null -eq $session) { $lastTrack = $null; [Console]::WriteLine('null'); continue }
    $properties = Await-Result ($session.TryGetMediaPropertiesAsync()) $propertiesType
    $info = $session.GetPlaybackInfo()
    $timeline = $session.GetTimelineProperties()
    $sample = @{
      title = [string]$properties.Title
      artist = [string]$properties.Artist
      album = [string]$properties.AlbumTitle
      sourceAppId = [string]$session.SourceAppUserModelId
      mediaType = [string]$info.PlaybackType
      status = [string]$info.PlaybackStatus
      rate = $info.PlaybackRate
      positionMs = $timeline.Position.TotalMilliseconds
      endMs = $timeline.EndTime.TotalMilliseconds
      updatedMs = $timeline.LastUpdatedTime.ToUnixTimeMilliseconds()
    }
    $track = $sample.sourceAppId, $sample.title, $sample.artist, $sample.album -join [char]0
    if ($track -cne $lastTrack) {
      $sample.artwork = Get-Cover $properties.Thumbnail
      $lastTrack = $track
    }
    [Console]::WriteLine(($sample | ConvertTo-Json -Compress))
  } catch { $lastTrack = $null; [Console]::WriteLine('null') }
}
`;

export function normalizePlayback(sample: unknown, now = Date.now()): PlaybackState | null {
  if (!sample || typeof sample !== 'object') return null;
  const {
    title,
    artist,
    status,
    rate,
    positionMs,
    endMs,
    updatedMs,
    album,
    sourceAppId,
    mediaType,
  } = sample as Record<string, unknown>;
  if (
    typeof title !== 'string' ||
    typeof artist !== 'string' ||
    typeof positionMs !== 'number' ||
    !Number.isFinite(positionMs) ||
    (status !== 'Playing' && status !== 'Paused' && status !== 'Stopped')
  )
    return null;

  // SMTC positions are relative to LastUpdatedTime. Some players update it only on seeks.
  const playing = status === 'Playing';
  const elapsed =
    playing && typeof updatedMs === 'number' && updatedMs > 0 ? Math.max(0, now - updatedMs) : 0;
  const speed = typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : 1;
  const end =
    typeof endMs === 'number' && Number.isFinite(endMs) && endMs > 0
      ? Math.min(endMs, Number.MAX_SAFE_INTEGER)
      : Number.MAX_SAFE_INTEGER;
  const state: PlaybackState = {
    title,
    artist,
    playing,
    positionMs: Math.max(0, Math.round(Math.min(end, positionMs + elapsed * speed))),
  };
  if (typeof sourceAppId === 'string') {
    state.track = {
      sourceAppId,
      album: typeof album === 'string' ? album : '',
      durationMs: end === Number.MAX_SAFE_INTEGER ? 0 : Math.round(end),
      rateMilli: Math.min(32000, Math.round(speed * 1000)),
      mediaType: typeof mediaType === 'string' ? mediaType : '',
    };
  }
  return state;
}

function watchSystemPlayback(
  publish: Listener,
  disconnected: () => void,
  onProcess: (pid?: number) => void
): () => void {
  if (process.platform !== 'win32' || !process.env.SystemRoot) {
    publish(null);
    return () => {};
  }
  const executable = path.join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
  const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-Command', MEDIA_READER], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  onProcess(child.pid);
  const lines = createInterface({ input: child.stdout });
  let timer: NodeJS.Timeout;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    onProcess(undefined);
    clearTimeout(timer);
    lines.close();
    child.kill();
  }
  function failed() {
    if (closed) return;
    close();
    publish(null);
    disconnected();
  }
  function poll() {
    timer = setTimeout(failed, 8000);
    child.stdin.write('\n');
  }
  child.once('error', failed);
  child.once('exit', failed);
  child.stdin.on('error', failed);
  lines.on('error', failed);
  lines.on('line', (line) => {
    if (closed) return;
    clearTimeout(timer);
    let state: PlaybackState | null;
    let artwork: string | undefined;
    try {
      const sample = JSON.parse(line);
      state = normalizePlayback(sample);
      artwork = sample?.artwork;
    } catch {
      state = null;
    }
    timer = setTimeout(poll, state?.playing ? 300 : 1000);
    publish(state, artwork);
  });
  poll();
  return close;
}

// One system session reader per host, shared across plugins and repeated requests.
export class NativePlayback {
  readerPid?: number;
  private readonly subscribers = new Map<string, number>();
  private stop?: () => void;
  private state?: PlaybackState | null;
  private cover: string | null = null;
  private initial?: PromiseWithResolvers<PlaybackState | null>;

  constructor(
    private readonly emit: (
      pluginId: string,
      generation: number,
      channel: string,
      payload: unknown
    ) => void,
    private readonly watch = watchSystemPlayback
  ) {}

  private watchUntilDisposed(publish: Listener): () => void {
    let retry: NodeJS.Timeout | undefined;
    let stop: (() => void) | undefined;
    let disposed = false;
    let delay = 2000;
    const connect = () => {
      if (disposed) return;
      stop = this.watch(
        (state, artwork) => {
          if (state) delay = 2000;
          publish(state, artwork);
        },
        () => {
          if (disposed) return;
          retry = setTimeout(connect, delay);
          delay = Math.min(delay * 2, 30000);
        },
        (pid) => {
          this.readerPid = pid;
        }
      );
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      stop?.();
    };
  }

  async subscribe(pluginId: string, generation: number): Promise<PlaybackState | null> {
    this.subscribers.set(pluginId, generation);
    if (!this.stop) {
      const initial = Promise.withResolvers<PlaybackState | null>();
      this.initial = initial;
      this.stop = this.watchUntilDisposed((state, artwork) => {
        if (this.initial !== initial) return;
        const previous = this.state;
        if (
          !state ||
          previous?.title !== state.title ||
          previous?.artist !== state.artist ||
          previous?.track?.sourceAppId !== state.track?.sourceAppId ||
          previous?.track?.album !== state.track?.album
        ) {
          this.cover =
            state && typeof artwork === 'string' && artwork.length <= 524288 ? artwork : null;
        }
        this.state = state;
        if (previous === undefined) {
          initial.resolve(state);
          return;
        }
        if (JSON.stringify(previous) === JSON.stringify(state)) return;
        for (const [id, gen] of this.subscribers) {
          try {
            this.emit(id, gen, 'media.playback.changed', state);
          } catch {
            // A window can exit between sampling and delivery. Keep other subscribers live.
            this.disposePlugin(id);
          }
        }
      });
    }
    return this.state === undefined ? this.initial.promise : this.state;
  }

  // Keep cover bytes out of the high-frequency progress stream.
  artwork(pluginId: string, generation: number) {
    if (this.subscribers.get(pluginId) !== generation || !this.state || !this.cover) return null;
    const { title, artist, track } = this.state;
    return { title, artist, sourceAppId: track?.sourceAppId ?? '', base64: this.cover };
  }

  disposePlugin(pluginId: string) {
    this.subscribers.delete(pluginId);
    if (!this.subscribers.size) this.dispose();
  }

  dispose() {
    this.subscribers.clear();
    this.initial?.resolve(null);
    this.initial = undefined;
    this.state = undefined;
    this.cover = null;
    this.stop?.();
    this.stop = undefined;
  }
}
