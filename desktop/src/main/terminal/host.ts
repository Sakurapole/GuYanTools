import { BrowserWindow } from 'electron';
import { ElevatedTerminalBroker } from './elevated_broker';
import { EventEmitter } from 'node:events';
import { JsTerminalHost } from '@guyantools/core';
import type {
  CreateTerminalSessionPayload,
  ResizeTerminalSessionPayload,
  TerminalEventEnvelope,
  TerminalProfile,
  TerminalSessionDescriptor,
} from '@/contracts/terminal';

class TerminalHost {
  private static readonly MAX_SESSION_BUFFER_CHARS = 2_000_000;

  private readonly host = new JsTerminalHost();
  private readonly emitter = new EventEmitter();
  private readonly sessionBuffers = new Map<string, string>();
  private readonly elevatedBroker = new ElevatedTerminalBroker();

  constructor() {
    this.elevatedBroker.on('event', (event: TerminalEventEnvelope) => {
      this.updateSessionBuffer(event);
      this.emitter.emit('event', event);
      this.broadcast(event);
    });

    this.host.registerEventSink((payload: string) => {
      try {
        const event = JSON.parse(payload) as TerminalEventEnvelope;
        this.updateSessionBuffer(event);
        this.emitter.emit('event', event);
        this.broadcast(event);
      } catch (error) {
        console.error('[TerminalHost] Failed to parse terminal event payload:', error);
      }
    });
  }

  dispose() {
    this.host.unregisterEventSink?.();
    this.emitter.removeAllListeners();
    this.elevatedBroker.removeAllListeners('event');
    this.sessionBuffers.clear();
  }

  onEvent(listener: (event: TerminalEventEnvelope) => void) {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }

  listProfiles(): TerminalProfile[] {
    return this.host.listProfiles();
  }

  listSessions(): TerminalSessionDescriptor[] {
    return [...this.host.listSessions(), ...this.elevatedBroker.listSessions()];
  }

  async createSession(payload: CreateTerminalSessionPayload): Promise<TerminalSessionDescriptor> {
    if (payload.admin) return this.elevatedBroker.createSession(payload);
    const session = this.host.createSession(payload);
    if (!this.sessionBuffers.has(session.sessionId)) {
      this.sessionBuffers.set(session.sessionId, '');
    }
    return session;
  }

  getBuffer(sessionId: string) {
    return this.sessionBuffers.get(sessionId) ?? this.elevatedBroker.getBuffer(sessionId);
  }

  clearBuffer(sessionId: string) {
    if (this.elevatedBroker.listSessions().some((session) => session.sessionId === sessionId)) {
      this.elevatedBroker.clearBuffer(sessionId);
      this.sessionBuffers.set(sessionId, '');
      return;
    }
    this.sessionBuffers.set(sessionId, '');
  }

  write(sessionId: string, data: string) {
    if (this.elevatedBroker.listSessions().some((session) => session.sessionId === sessionId)) {
      this.elevatedBroker.write(sessionId, data);
      return;
    }
    this.host.write(sessionId, data);
  }

  resizeSession(payload: ResizeTerminalSessionPayload) {
    if (this.elevatedBroker.listSessions().some((session) => session.sessionId === payload.sessionId)) {
      this.elevatedBroker.resize(payload);
      return;
    }
    this.host.resizeSession(payload);
  }

  killSession(sessionId: string) {
    if (this.elevatedBroker.listSessions().some((session) => session.sessionId === sessionId)) {
      this.elevatedBroker.kill(sessionId);
      return;
    }
    this.host.killSession(sessionId);
  }

  attachSession(sessionId: string, target: string) {
    if (this.elevatedBroker.listSessions().some((session) => session.sessionId === sessionId)) {
      this.elevatedBroker.attach(sessionId, target);
      return;
    }
    this.host.attachSession(sessionId, target);
  }

  attachToMain(sessionId: string) {
    this.attachSession(sessionId, 'main');
  }

  closeDetachedView(sessionId: string, target: string) {
    if (this.elevatedBroker.listSessions().some((session) => session.sessionId === sessionId)) {
      this.elevatedBroker.attach(sessionId, target);
      return;
    }
    this.host.closeDetachedView(sessionId, target);
  }

  private updateSessionBuffer(event: TerminalEventEnvelope) {
    if (event.eventType === 'data') {
      this.appendSessionBuffer(event.sessionId, event.data ?? '');
      return;
    }

    if (event.eventType === 'exit') {
      this.sessionBuffers.delete(event.sessionId);
    }
  }

  private appendSessionBuffer(sessionId: string, data: string) {
    if (!data) return;

    const previous = this.sessionBuffers.get(sessionId) ?? '';
    const next = `${previous}${data}`;
    if (next.length <= TerminalHost.MAX_SESSION_BUFFER_CHARS) {
      this.sessionBuffers.set(sessionId, next);
      return;
    }

    this.sessionBuffers.set(
      sessionId,
      next.slice(next.length - TerminalHost.MAX_SESSION_BUFFER_CHARS)
    );
  }

  private broadcast(event: TerminalEventEnvelope) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('terminal:event', event);
      }
    }
  }
}

export const terminalHost = new TerminalHost();
