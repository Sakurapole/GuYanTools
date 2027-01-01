import type { NativeRuntimeHandle } from '@/main/native-runtime/manager';

interface PausedWindow {
  runtime: NativeRuntimeHandle;
  hide: boolean;
  pending: boolean;
}

/** Temporary window actions for the blank-desktop gesture. Never start a plugin here. */
export class DesktopNativeWindows {
  private readonly paused = new Map<string, PausedWindow>();

  constructor(private readonly current: (runtime: NativeRuntimeHandle) => boolean) {}

  setBlank(blank: boolean, runtimes: readonly NativeRuntimeHandle[] = []) {
    if (blank) {
      for (const runtime of runtimes) {
        if (
          this.paused.has(runtime.pluginId) ||
          runtime.summary().state !== 'visible' ||
          !this.current(runtime)
        )
          continue;
        this.paused.set(runtime.pluginId, { runtime, hide: true, pending: false });
      }
    }
    for (const window of this.paused.values()) {
      window.hide = blank;
      if (!window.pending) void this.sync(window);
    }
  }

  // Explicit window commands and process removal supersede a pending gesture.
  forget(pluginId: string) {
    this.paused.delete(pluginId);
  }

  clear() {
    this.paused.clear();
  }

  private async sync(window: PausedWindow) {
    const { runtime } = window;
    const current = () => this.paused.get(runtime.pluginId) === window && this.current(runtime);
    window.pending = true;
    try {
      // One outstanding request per window. A second gesture can arrive before
      // the SDK acknowledges the first one. Only send the latest desired state.
      while (current()) {
        const hide = window.hide;
        if (runtime.summary().state !== (hide ? 'visible' : 'hidden')) break;
        const reply = await runtime.invoke('runtime.window.action', {
          action: hide ? 'hide' : 'show',
        });
        if (!current() || !(reply as { accepted?: boolean } | null)?.accepted) break;
        runtime.setVisible(!hide);
        if (hide === window.hide) break;
      }
    } catch {
      // A window may close or lose its authorization while the request is queued.
    } finally {
      window.pending = false;
      if (
        this.paused.get(runtime.pluginId) === window &&
        (!window.hide || runtime.summary().state !== 'hidden' || !this.current(runtime))
      ) {
        this.paused.delete(runtime.pluginId);
      }
    }
  }
}
