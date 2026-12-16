import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';

export interface PlaybackState {
  title: string;
  artist: string;
  positionMs: number;
  playing: boolean;
}

type Listener = (state: PlaybackState | null) => void;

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
$manager = Await-Result ($managerType::RequestAsync()) $managerType
while ($null -ne [Console]::ReadLine()) {
  try {
    $session = $manager.GetCurrentSession()
    if ($null -eq $session) { [Console]::WriteLine('null'); continue }
    $properties = Await-Result ($session.TryGetMediaPropertiesAsync()) $propertiesType
    $info = $session.GetPlaybackInfo()
    $timeline = $session.GetTimelineProperties()
    $sample = @{
      title = $properties.Title
      artist = $properties.Artist
      status = [string]$info.PlaybackStatus
      rate = $info.PlaybackRate
      positionMs = $timeline.Position.TotalMilliseconds
      endMs = $timeline.EndTime.TotalMilliseconds
      updatedMs = $timeline.LastUpdatedTime.ToUnixTimeMilliseconds()
    }
    [Console]::WriteLine(($sample | ConvertTo-Json -Compress))
  } catch { [Console]::WriteLine('null') }
}
`;

export function normalizePlayback(sample: unknown, now = Date.now()): PlaybackState | null {
  if (!sample || typeof sample !== 'object') return null;
  const { title, artist, status, rate, positionMs, endMs, updatedMs } = sample as Record<
    string,
    unknown
  >;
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
  const speed = typeof rate === 'number' && Number.isFinite(rate) ? rate : 1;
  const end = typeof endMs === 'number' && endMs > 0 ? endMs : Number.MAX_SAFE_INTEGER;
  return {
    title,
    artist,
    playing,
    positionMs: Math.max(0, Math.round(Math.min(end, positionMs + elapsed * speed))),
  };
}

function watchSystemPlayback(publish: Listener): () => void {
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
  const lines = createInterface({ input: child.stdout });
  let timer: NodeJS.Timeout;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    lines.close();
    child.kill();
  }
  function failed() {
    if (closed) return;
    close();
    publish(null);
  }
  function poll() {
    timer = setTimeout(failed, 5000);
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
    try {
      state = normalizePlayback(JSON.parse(line));
    } catch {
      state = null;
    }
    timer = setTimeout(poll, state?.playing ? 300 : 1000);
    publish(state);
  });
  poll();
  return close;
}

// One system session reader per host, shared across plugins and repeated requests.
export class NativePlayback {
  private readonly subscribers = new Map<string, number>();
  private stop?: () => void;
  private state?: PlaybackState | null;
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

  async subscribe(pluginId: string, generation: number): Promise<PlaybackState | null> {
    this.subscribers.set(pluginId, generation);
    if (!this.stop) {
      const initial = Promise.withResolvers<PlaybackState | null>();
      this.initial = initial;
      this.stop = this.watch((state) => {
        if (this.initial !== initial) return;
        const previous = this.state;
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

  disposePlugin(pluginId: string) {
    this.subscribers.delete(pluginId);
    if (!this.subscribers.size) this.dispose();
  }

  dispose() {
    this.subscribers.clear();
    this.initial?.resolve(null);
    this.initial = undefined;
    this.state = undefined;
    this.stop?.();
    this.stop = undefined;
  }
}
