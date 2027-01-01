import type {
  AndroidInputConfig,
  AndroidInputState,
  AndroidInputStatus,
} from '@/contracts/android-tools';
import type { AndroidUhidSession } from './android_uhid_service';
import { normalizeAccelerator } from '@/shared/shortcuts';
import { inputShortcut, keyboardReport } from './input_keys';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

const routerDebugLog = (message: string) => {
  try {
    fs.appendFileSync(
      path.join(app.getPath('userData'), 'android-input-debug.log'),
      `${new Date().toISOString()} ${message}\n`
    );
  } catch {
    /* diagnostics only */
  }
};

export interface NativeInputEvent {
  kind: 'move' | 'button' | 'wheel' | 'key';
  x?: number;
  y?: number;
  dx?: number;
  dy?: number;
  button?: number;
  down?: boolean;
  delta?: number;
  code?: number;
  modifiers?: number;
  shortcut?: string;
  isWinKey?: boolean;
  isAltTab?: boolean;
  isVolumeKey?: boolean;
}
export function parseNativeInputEvent(first: unknown, payload?: unknown): NativeInputEvent | null {
  // napi-rs CalleeHandled callbacks use (error, value). Older bindings
  // delivered the value alone.
  const data = payload === undefined ? first : payload;
  if (payload !== undefined && first != null) return null;
  try {
    const event: unknown = typeof data === 'string' ? JSON.parse(data) : data;
    if (
      !event ||
      typeof event !== 'object' ||
      !('kind' in event) ||
      !['move', 'wheel', 'button', 'key'].includes(String(event.kind))
    )
      return null;
    return event as NativeInputEvent;
  } catch {
    return null;
  }
}

export interface WindowsInputBridge {
  start(
    listener: (event: NativeInputEvent) => void,
    policy: Pick<AndroidInputConfig, 'preserveWinKey' | 'preserveAltTab' | 'preserveVolumeKeys'>
  ): void;
  stop(): void;
  getCursor(): { x: number; y: number };
  setCursor(x: number, y: number): void;
  setBlocked(blocked: boolean): void;
}
export interface InputRouterDependencies {
  bridge: WindowsInputBridge;
  uhid: Pick<AndroidUhidSession, 'start' | 'stop' | 'sendKeyboardReport' | 'sendMouseReport'> & {
    onDisconnected?: (listener: () => void) => () => boolean;
  };
  screen?: { width: number; height: number };
}

export class AndroidInputRouter {
  private config: AndroidInputConfig | null = null;
  private state: AndroidInputState = 'windows';
  private serial = '';
  private virtualCursor = { x: 0, y: 0 };
  private readonly listeners = new Set<(status: AndroidInputStatus) => void>();
  private edgeTimer: ReturnType<typeof setTimeout> | null = null;
  private edgeTravel = 0;
  private pressedKeys = new Set<number>();
  private lastEscapeAt = 0;
  private mouseButtons = 0;
  private wheelDelta = 0;
  private shortcut = '';
  private starting = false;
  private nativeKeys = new Set<number>();

  constructor(private readonly deps: InputRouterDependencies) {
    this.deps.uhid.onDisconnected?.(() => this.handleUhidDisconnect());
  }

  async start(config: AndroidInputConfig) {
    routerDebugLog(`router start state=${this.state} serial=${config.deviceSerial}`);
    if (this.starting || this.config || (this.state !== 'windows' && this.state !== 'suspended'))
      throw new Error('ANDROID_INPUT_ALREADY_RUNNING');
    this.starting = true;
    this.config = config;
    this.serial = config.deviceSerial;
    this.shortcut = normalizeAccelerator(config.toggleShortcut);
    try {
      await this.deps.uhid.start(config.deviceSerial);
      routerDebugLog('router uhid started');
      if (this.config !== config) throw new Error('ANDROID_INPUT_SUSPENDED');
      this.deps.bridge.start((event) => this.handleNativeEvent(event), {
        preserveWinKey: config.preserveWinKey,
        preserveAltTab: config.preserveAltTab,
        preserveVolumeKeys: config.preserveVolumeKeys,
      });
      routerDebugLog('router native bridge started');
      this.emit('windows');
      return this.status();
    } catch (error) {
      routerDebugLog(
        `router start error=${error instanceof Error ? error.message : String(error)}`
      );
      await this.stop('start-failed');
      throw error;
    } finally {
      this.starting = false;
    }
  }

  async stop(reason = 'user') {
    this.clearEdgeTimer();
    this.config = null;
    this.serial = '';
    try {
      this.flushKeys();
    } catch {
      /* device may already be disconnected */
    }
    try {
      this.deps.bridge.stop();
    } catch {
      /* hook cleanup is best effort */
    }
    try {
      this.deps.bridge.setBlocked(false);
    } catch {
      /* release Windows input before waiting for ADB */
    }
    const suspended = reason !== 'user';
    this.emit(
      suspended ? 'suspended' : 'windows',
      reason === 'disconnect'
        ? 'ANDROID_UHID_DISCONNECTED'
        : suspended
          ? 'ANDROID_INPUT_SUSPENDED'
          : undefined
    );
    try {
      await this.deps.uhid.stop();
    } catch {
      /* remote cleanup is best effort */
    }
  }

  async toggle() {
    routerDebugLog(`router toggle state=${this.state} config=${Boolean(this.config)}`);
    if (this.state === 'android' || this.state === 'entering') await this.returnToWindows();
    else if (this.config) await this.enterAndroid();
    return this.status();
  }

  handleNativeEvent(event: NativeInputEvent) {
    try {
      this.handleNativeEventInternal(event);
    } catch {
      this.handleUhidDisconnect();
    }
  }

  private handleNativeEventInternal(event: NativeInputEvent) {
    if (!this.config || this.state === 'suspended') return;
    if (event.kind === 'key') {
      const code = event.code ?? 0;
      if (event.down && code && this.nativeKeys.has(code)) return;
      if (event.down) this.nativeKeys.add(code);
      else this.nativeKeys.delete(code);
      const shortcut = event.shortcut
        ? normalizeAccelerator(event.shortcut)
        : inputShortcut(code, this.nativeKeys);
      if (
        event.down &&
        shortcut &&
        (shortcut === this.shortcut || shortcut === 'CommandOrControl+Alt+A')
      ) {
        this.nativeKeys.clear();
        void this.toggle();
        return;
      }
    }
    if (this.state === 'windows' || this.state === 'entering') {
      if (event.kind === 'move' && this.atConfiguredEdge(event.x ?? 0, event.y ?? 0)) {
        this.edgeTravel += Math.abs(event.dx ?? 0) + Math.abs(event.dy ?? 0);
        if (this.edgeTravel >= this.config.edgeThresholdPx) {
          if (!this.edgeTimer)
            this.edgeTimer = setTimeout(() => {
              void this.enterAndroid();
            }, this.config.edgeDelayMs);
          if (this.state !== 'entering') this.emit('entering');
        }
      } else {
        this.edgeTravel = 0;
        this.clearEdgeTimer();
        if (this.state === 'entering') {
          this.state = 'windows';
          this.emit('windows');
        }
      }
      return;
    }
    if (this.state !== 'android') return;
    if (event.kind === 'move') {
      this.virtualCursor.x = Math.max(
        0,
        Math.min(this.config.androidWidth - 1, this.virtualCursor.x + (event.dx ?? 0))
      );
      this.virtualCursor.y = Math.max(
        0,
        Math.min(this.config.androidHeight - 1, this.virtualCursor.y + (event.dy ?? 0))
      );
      if (this.atAndroidReturnEdge(event.dx ?? 0, event.dy ?? 0)) {
        void this.returnToWindows();
        return;
      }
      this.deps.uhid.sendMouseReport({
        buttons: this.mouseButtons,
        dx: Math.max(-127, Math.min(127, event.dx ?? 0)),
        dy: Math.max(-127, Math.min(127, event.dy ?? 0)),
        wheel: 0,
      });
    } else if (event.kind === 'wheel') {
      // Windows sends WHEEL_DELTA units; HID expects individual detents.
      this.wheelDelta += event.delta ?? 0;
      const steps = Math.trunc(this.wheelDelta / 120);
      if (!steps) return;
      this.wheelDelta %= 120;
      this.deps.uhid.sendMouseReport({
        buttons: this.mouseButtons,
        dx: 0,
        dy: 0,
        wheel: Math.max(-127, Math.min(127, steps)),
      });
    } else if (event.kind === 'button') {
      const mask = 1 << (event.button ?? 0);
      this.mouseButtons = event.down ? this.mouseButtons | mask : this.mouseButtons & ~mask;
      this.deps.uhid.sendMouseReport({ buttons: this.mouseButtons, dx: 0, dy: 0, wheel: 0 });
    } else if (event.kind === 'key') {
      const code = event.code ?? 0;
      if (code === 27 && event.down) {
        const now = Date.now();
        if (now - this.lastEscapeAt <= 400) {
          void this.stop('emergency');
          return;
        }
        this.lastEscapeAt = now;
      }
      const isWinKey = event.isWinKey || code === 91 || code === 92;
      const isAltTab =
        event.isAltTab ||
        (code === 9 &&
          (this.nativeKeys.has(18) || this.nativeKeys.has(164) || this.nativeKeys.has(165)));
      const isVolumeKey = event.isVolumeKey || [175, 174, 173].includes(code);
      if (
        (isWinKey && this.config.preserveWinKey) ||
        (isAltTab && this.config.preserveAltTab) ||
        (isVolumeKey && this.config.preserveVolumeKeys)
      )
        return;
      if (event.down) this.pressedKeys.add(code);
      else if (!this.pressedKeys.delete(code)) return;
      this.deps.uhid.sendKeyboardReport(keyboardReport(this.pressedKeys));
    }
  }

  onStatus(listener: (status: AndroidInputStatus) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  status(): AndroidInputStatus {
    return {
      state: this.state,
      running: this.config !== null,
      deviceSerial: this.serial,
      virtualCursor: { ...this.virtualCursor },
    };
  }
  private async enterAndroid() {
    if (!this.config) return;
    this.clearEdgeTimer();
    const cursor = this.deps.bridge.getCursor();
    const screen = this.deps.screen ?? { width: 1920, height: 1080 };
    this.virtualCursor = {
      x: this.mapCoordinate(cursor.x, screen.width, this.config.androidWidth),
      y: this.mapCoordinate(cursor.y, screen.height, this.config.androidHeight),
    };
    if (this.config.placement === 'right') this.virtualCursor.x = 0;
    if (this.config.placement === 'left') this.virtualCursor.x = this.config.androidWidth - 1;
    if (this.config.placement === 'top') this.virtualCursor.y = this.config.androidHeight - 1;
    if (this.config.placement === 'bottom') this.virtualCursor.y = 0;
    this.state = 'android';
    routerDebugLog('router entered android');
    this.deps.bridge.setBlocked(true);
    this.emit('android');
  }
  private async returnToWindows() {
    if (!this.config) return;
    this.clearEdgeTimer();
    this.state = 'returning';
    this.emit('returning');
    try {
      try {
        this.flushKeys();
      } catch {
        /* continue releasing Windows input */
      }
      const screen = this.deps.screen ?? { width: 1920, height: 1080 };
      let x = this.mapCoordinate(this.virtualCursor.x, this.config.androidWidth, screen.width);
      let y = this.mapCoordinate(this.virtualCursor.y, this.config.androidHeight, screen.height);
      if (this.config.placement === 'right') x = screen.width - 1;
      if (this.config.placement === 'left') x = 0;
      if (this.config.placement === 'top') y = 0;
      if (this.config.placement === 'bottom') y = screen.height - 1;
      try {
        this.deps.bridge.setCursor(x, y);
      } catch {
        /* cursor restoration is best effort */
      }
    } finally {
      try {
        this.deps.bridge.setBlocked(false);
      } catch {
        /* release attempt remains unconditional */
      }
    }
    this.state = 'windows';
    this.emit('windows');
  }
  private mapCoordinate(value: number, sourceSize: number, targetSize: number) {
    if (sourceSize <= 1 || targetSize <= 1) return 0;
    const ratio = Math.max(0, Math.min(1, value / (sourceSize - 1)));
    return Math.round(ratio * (targetSize - 1));
  }
  private atConfiguredEdge(x: number, y: number) {
    const c = this.config!;
    return c.placement === 'right'
      ? x >= (this.deps.screen?.width ?? 1920) - 1
      : c.placement === 'left'
        ? x <= 0
        : c.placement === 'top'
          ? y <= 0
          : y >= (this.deps.screen?.height ?? 1080) - 1;
  }
  private atAndroidReturnEdge(dx: number, dy: number) {
    const c = this.config!;
    return c.placement === 'right'
      ? dx < 0 && this.virtualCursor.x <= 0
      : c.placement === 'left'
        ? dx > 0 && this.virtualCursor.x >= c.androidWidth - 1
        : c.placement === 'top'
          ? dy > 0 && this.virtualCursor.y >= c.androidHeight - 1
          : dy < 0 && this.virtualCursor.y <= 0;
  }
  private flushKeys() {
    const hadKeys = this.pressedKeys.size > 0;
    const hadButtons = this.mouseButtons !== 0;
    this.pressedKeys.clear();
    this.nativeKeys.clear();
    this.mouseButtons = 0;
    this.wheelDelta = 0;
    this.lastEscapeAt = 0;
    this.edgeTravel = 0;
    if (hadKeys) this.deps.uhid.sendKeyboardReport({ modifiers: 0, keys: [] });
    if (hadButtons) this.deps.uhid.sendMouseReport({ buttons: 0, dx: 0, dy: 0, wheel: 0 });
  }
  private handleUhidDisconnect() {
    if (!this.config) return;
    routerDebugLog(`router uhid disconnect state=${this.state}`);
    void this.stop('disconnect');
  }
  private clearEdgeTimer() {
    if (this.edgeTimer) clearTimeout(this.edgeTimer);
    this.edgeTimer = null;
  }
  private emit(state: AndroidInputState, errorCode?: string) {
    this.state = state;
    const status = { ...this.status(), errorCode };
    for (const listener of this.listeners) listener(status);
  }
}
