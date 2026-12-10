import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type {
  DetachedTerminalSessionKind,
  TerminalEventEnvelope,
  TerminalProfile,
  TerminalSessionDescriptor,
} from '@/contracts/terminal';
import type { SshEventEnvelope, SshProfile, SshSessionDescriptor } from '@/contracts/ssh';
import {
  appendBoundedTerminalOutput,
  TERMINAL_RENDER_BUFFER_LIMIT,
} from '@/windows/main/composables/terminal-output-buffer';

/**
 * Lightweight terminal store for detached (independent) terminal windows.
 *
 * Unlike the full `terminal_store` used in the main window, this store
 * manages a single terminal session. It subscribes to IPC events and
 * filters only those matching its bound `sessionId`.
 */
export const useDetachedTerminalStore = defineStore('detached-terminal', () => {
  // ── Bound session identity ──────────────────────────────────
  const sessionId = ref('');
  const attachedTarget = ref('');
  const sessionKind = ref<DetachedTerminalSessionKind>('local');
  const profileLabel = ref('Terminal');
  const profileId = ref('');
  const status = ref<string>('running');
  const processId = ref<number | undefined>(undefined);

  // ── Buffer & error ──────────────────────────────────────────
  const buffer = ref('');
  const error = ref('');

  // ── Profiles ────────────────────────────────────────────────
  const profiles = ref<TerminalProfile[]>([]);
  const sshProfiles = ref<SshProfile[]>([]);

  // ── Event subscription handle ───────────────────────────────
  let removeListener: (() => void) | null = null;
  const outputListeners = new Set<(event: { data?: string; clear?: boolean }) => void>();
  let bufferGeneration = 0;
  let outputRevision = 0;

  const isRunning = computed(() => {
    if (sessionKind.value === 'ssh') {
      return status.value === 'connected' || status.value === 'connecting';
    }
    return status.value === 'running';
  });

  /**
   * Initialize the store by binding to a specific session.
   * Loads profiles, subscribes to terminal events, and focuses
   * the single session this window is responsible for.
   */
  async function initialize(
    sid: string,
    target: string,
    label?: string,
    kind: DetachedTerminalSessionKind = 'local'
  ) {
    sessionId.value = sid;
    attachedTarget.value = target;
    sessionKind.value = kind;
    if (label) {
      profileLabel.value = label;
    }

    ensureEventSubscription();

    if (kind === 'local') {
      profiles.value = await window.terminalApi.listProfiles();

      // Resolve initial session status from main process
      const sessions = await window.terminalApi.listSessions();
      const match = sessions.find((s: TerminalSessionDescriptor) => s.sessionId === sid);
      if (match) {
        status.value = match.status;
        profileId.value = match.profileId;
        processId.value = match.processId;
        if (!label) {
          profileLabel.value = match.profileLabel;
        }
      }
      buffer.value = await window.terminalApi.getBuffer(sid);
    } else {
      profiles.value = [];
      sshProfiles.value = await window.sshApi.listProfiles();
      const sessions = await window.sshApi.listSessions();
      const match = sessions.find((s: SshSessionDescriptor) => s.sessionId === sid);
      if (match) {
        status.value = match.status;
        profileId.value = match.profileId;
        if (!label) {
          profileLabel.value = match.profileLabel;
        }
      }
      const revisionAtRequest = outputRevision;
      const snapshot = await window.sshApi.getBufferSnapshot(sid);
      if (revisionAtRequest === outputRevision && snapshot.bufferGeneration >= bufferGeneration) {
        bufferGeneration = snapshot.bufferGeneration;
        buffer.value = snapshot.buffer.slice(-TERMINAL_RENDER_BUFFER_LIMIT);
      }
    }
  }

  function ensureEventSubscription() {
    if (removeListener) return;
    removeListener =
      sessionKind.value === 'ssh'
        ? window.sshApi.onEvent(handleSshEvent)
        : window.terminalApi.onEvent(handleTerminalEvent);
  }

  function handleTerminalEvent(event: TerminalEventEnvelope) {
    // Only process events for the bound session
    if (event.sessionId !== sessionId.value) return;

    switch (event.eventType) {
      case 'data': {
        buffer.value = appendBoundedTerminalOutput(
          buffer.value,
          event.data ?? '',
          TERMINAL_RENDER_BUFFER_LIMIT
        );
        break;
      }
      case 'state': {
        if (event.status) {
          status.value = event.status;
        }
        if (event.processId !== undefined) {
          processId.value = event.processId;
        }
        break;
      }
      case 'exit': {
        status.value = 'exited';
        break;
      }
      case 'error': {
        if (event.status) {
          status.value = event.status;
        }
        error.value = event.message ?? 'Unknown terminal error';
        break;
      }
      default:
        break;
    }
  }

  function handleSshEvent(event: SshEventEnvelope) {
    if (event.sessionId !== sessionId.value) return;

    if (event.eventType === 'buffer-clear') {
      const generation = event.bufferGeneration ?? 0;
      if (generation < bufferGeneration) return;
      bufferGeneration = generation;
      outputRevision += 1;
      buffer.value = '';
      for (const listener of outputListeners) listener({ clear: true });
      return;
    }

    switch (event.eventType) {
      case 'data': {
        const generation = event.bufferGeneration ?? bufferGeneration;
        if (generation < bufferGeneration) break;
        bufferGeneration = generation;
        outputRevision += 1;
        const data = event.data ?? '';
        buffer.value = appendBoundedTerminalOutput(
          buffer.value,
          data,
          TERMINAL_RENDER_BUFFER_LIMIT
        );
        for (const listener of outputListeners) listener({ data });
        break;
      }
      case 'state': {
        if (event.status) {
          status.value = event.status;
        }
        break;
      }
      case 'exit': {
        status.value = 'exited';
        break;
      }
      case 'error': {
        if (event.status) {
          status.value = event.status;
        } else {
          status.value = 'failed';
        }
        error.value = event.message ?? 'Unknown SSH error';
        break;
      }
      default:
        break;
    }
  }

  async function write(data: string) {
    if (sessionKind.value === 'ssh') {
      await window.sshApi.write(sessionId.value, data);
      return;
    }
    await window.terminalApi.write(sessionId.value, data);
  }

  async function resize(cols: number, rows: number) {
    if (sessionKind.value === 'ssh') {
      await window.sshApi.resizeSession({
        sessionId: sessionId.value,
        cols,
        rows,
      });
      return;
    }
    await window.terminalApi.resizeSession({
      sessionId: sessionId.value,
      cols,
      rows,
      pixelWidth: 1,
      pixelHeight: 1,
    });
  }

  function setOutputPaused(paused: boolean) {
    if (sessionKind.value !== 'ssh') return Promise.resolve();
    return window.sshApi.setOutputPaused(sessionId.value, paused);
  }

  function onOutput(listener: (event: { data?: string; clear?: boolean }) => void) {
    outputListeners.add(listener);
    return () => outputListeners.delete(listener);
  }

  async function kill() {
    try {
      if (sessionKind.value === 'ssh') {
        await window.sshApi.disconnect(sessionId.value);
      } else {
        await window.terminalApi.killSession(sessionId.value);
      }
    } catch (err) {
      console.warn(`[DetachedTerminalStore] Failed to kill session ${sessionId.value}:`, err);
    }
  }

  function clearBuffer() {
    buffer.value = '';
    outputRevision += 1;
    if (sessionKind.value === 'local') {
      void window.terminalApi.clearBuffer(sessionId.value);
    } else {
      void window.sshApi.clearBuffer(sessionId.value);
    }
  }

  /**
   * Dispose event subscription. Called when the detached window unmounts.
   */
  function dispose() {
    if (removeListener) {
      removeListener();
      removeListener = null;
    }
  }

  return {
    sessionId,
    attachedTarget,
    sessionKind,
    profileLabel,
    profileId,
    status,
    processId,
    buffer,
    error,
    profiles,
    sshProfiles,
    isRunning,
    initialize,
    write,
    resize,
    setOutputPaused,
    onOutput,
    kill,
    clearBuffer,
    dispose,
  };
});
