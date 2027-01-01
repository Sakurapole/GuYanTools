import path from 'node:path';
import { app, screen } from 'electron';
import {
  NATIVE_SCREENSHOT_CHANNELS as channels,
  type NativeRecordingOpen,
  type NativeRecordingStop,
  type NativeRecordingEvent,
} from '@/contracts/native_screenshot';
import type { NativeRuntimeHandle } from '@/main/native-runtime/manager';
import { createRecordingWindow, type PlaybackOptions } from './recording_window';
import {
  discardRecording,
  RecordingFile,
  recoveryCandidates,
  releaseReservation,
  reserveRecording,
  type RecordingSlot,
} from './recording_files';

type Runtime = Pick<NativeRuntimeHandle, 'invoke' | 'generation'>;
type Selection = Omit<NativeRecordingOpen, 'recordingId' | 'outputPath' | 'hasRecovery'>;
export type RecordingAccess = Pick<PlaybackOptions, 'theme' | 'surfaceMode' | 'canSave'>;

interface Active {
  selection: Selection;
  runtime: Runtime;
  access: RecordingAccess;
  slot?: RecordingSlot;
  processing?: boolean;
  invalidate?: () => void;
  stopping?: Promise<void>;
}

function stillMatches(selection: Selection) {
  const { id, scaleFactor, logicalBounds: bounds } = selection.display;
  const current = screen.getAllDisplays().find((display) => display.id === id);
  return (
    current &&
    current.scaleFactor === scaleFactor &&
    (selection.display.rotation == null || current.rotation === selection.display.rotation) &&
    current.bounds.x === bounds.x &&
    current.bounds.y === bounds.y &&
    current.bounds.width === bounds.width &&
    current.bounds.height === bounds.height
  );
}

async function discard(slot: RecordingSlot) {
  await discardRecording(slot).catch(() => console.warn('[recording] temporary cleanup deferred'));
}

async function releaseEmpty(slot: RecordingSlot) {
  await releaseReservation(slot).catch(() =>
    console.warn('[recording] empty slot cleanup deferred')
  );
}

export class RecordingSessions {
  private active?: Active;
  private readonly players = new Map<string, () => void>();

  get busy() {
    return !!this.active;
  }

  private get root() {
    return path.join(app.getPath('userData'), 'screen-recordings');
  }

  private clear(active: Active) {
    active.invalidate?.();
    if (this.active === active) this.active = undefined;
  }

  private async recoveries(current: RecordingSlot) {
    return recoveryCandidates(this.root, new Set([current.id, ...this.players.keys()]));
  }

  async open(
    selection: Selection,
    runtime: Runtime,
    access: RecordingAccess,
    valid: () => boolean
  ) {
    if (this.active) throw new Error('SCREEN_RECORDING_BUSY');
    if (!stillMatches(selection)) throw new Error('SCREENSHOT_DISPLAY_UNAVAILABLE');
    const active: Active = { selection, runtime, access };
    this.active = active;
    let requested = false;
    try {
      const slot = await reserveRecording(this.root);
      active.slot = slot;
      const hasRecovery = (await this.recoveries(slot)).length > 0;
      if (this.active !== active || !valid() || !stillMatches(selection))
        throw new Error('SCREENSHOT_SESSION_INVALID');
      const changed = (_: Electron.Event, display: Electron.Display, metrics?: string[]) => {
        if (display.id !== selection.display.id || this.active !== active) return;
        if (metrics && !metrics.some((m) => ['bounds', 'scaleFactor', 'rotation'].includes(m)))
          return;
        void this.stopNative(active, '显示器已更改，请重新框选');
      };
      screen.on('display-removed', changed);
      screen.on('display-metrics-changed', changed);
      active.invalidate = () => {
        screen.off('display-removed', changed);
        screen.off('display-metrics-changed', changed);
      };
      const payload: NativeRecordingOpen = {
        ...selection,
        recordingId: slot.id,
        outputPath: slot.file,
        hasRecovery,
      };
      requested = true;
      const ack = (await runtime.invoke(channels.recordOpen, payload, 10000)) as {
        accepted?: boolean;
      };
      if (!ack?.accepted || this.active !== active || !valid() || active.stopping)
        throw new Error('SCREENSHOT_SESSION_INVALID');
    } catch (error) {
      if (requested) await this.stopNative(active);
      this.clear(active);
      if (active.slot) await releaseEmpty(active.slot);
      throw error;
    }
  }

  private async stopNative(active: Active, reason?: string) {
    if (!active.slot) return;
    const payload: NativeRecordingStop = { recordingId: active.slot.id, reason };
    const request = async () => {
      try {
        await active.runtime.invoke(channels.recordStop, payload, 6000);
      } catch {
        // The runtime can disappear during shutdown. Leave recovery data intact.
        console.warn('[recording] native stop not acknowledged');
      }
    };
    if (!reason) return request();
    return (active.stopping ??= request());
  }

  async shutdown() {
    const active = this.active;
    if (active) {
      this.clear(active);
      // The plugin finishes the MP4 before acknowledging. A forced process
      // exit leaves the last complete fragments available at the next start.
      await this.stopNative(active);
      if (active.slot) await releaseEmpty(active.slot);
    }
  }

  private async recover(current: RecordingSlot) {
    for (const candidate of await this.recoveries(current)) {
      try {
        return await RecordingFile.open(candidate, true);
      } catch {
        /* A crash before the first fragment has no playable frames. */
      }
    }
    throw new Error('没有可恢复的完整片段');
  }

  async event(input: NativeRecordingEvent, generation: number) {
    const active = this.active;
    if (
      !active?.slot ||
      active.processing ||
      generation !== active.runtime.generation ||
      input?.sessionId !== active.selection.sessionId ||
      input.recordingId !== active.slot.id
    )
      throw new Error('SCREEN_RECORDING_INVALID');
    active.processing = true;
    const current = active.slot;
    try {
      if (input.action === 'discarded' || input.action === 'retained') {
        this.clear(active);
        if (input.action === 'discarded') await discard(current);
        return { accepted: true };
      }
      if (input.action !== 'completed' && input.action !== 'recover')
        throw new Error('SCREEN_RECORDING_INVALID');
      const complete = input.action === 'completed' ? input : undefined;
      if (
        complete &&
        (![complete.width, complete.height].every(
          (v) => Number.isSafeInteger(v) && v > 0 && v <= 16384
        ) ||
          !Number.isSafeInteger(complete.durationMs) ||
          complete.durationMs < 0 ||
          (complete.notice != null && typeof complete.notice !== 'string'))
      )
        throw new Error('SCREEN_RECORDING_INVALID');
      const file = complete ? await RecordingFile.open(current) : await this.recover(current);
      try {
        if (this.active !== active) throw new Error('SCREEN_RECORDING_CLOSED');
        const { window, ready, preserve } = createRecordingWindow(file, {
          ...active.access,
          displayId: active.selection.display.id,
          width: complete?.width ?? active.selection.region.width,
          height: complete?.height ?? active.selection.region.height,
          durationMs: complete?.durationMs ?? 0,
          notice: file.recovered
            ? '已恢复完整的录屏片段，请及时保存'
            : complete?.notice?.slice(0, 240),
        });
        this.players.set(file.slot.id, preserve);
        window.once('closed', () => this.players.delete(file.slot.id));
        await ready;
      } catch (error) {
        await file.close(false);
        throw error;
      }
      this.clear(active);
      if (!complete) await discard(current);
      return { accepted: true };
    } finally {
      active.processing = false;
    }
  }

  dispose() {
    if (this.active) {
      if (this.active.slot) void releaseEmpty(this.active.slot);
      this.clear(this.active);
    }
    for (const preserve of this.players.values()) preserve();
    this.players.clear();
  }
}
