import { app } from 'electron';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import net, { type Socket } from 'node:net';
import path from 'node:path';
import { existsSync } from 'node:fs';
import type { CreateTerminalSessionPayload, ResizeTerminalSessionPayload, TerminalEventEnvelope, TerminalSessionDescriptor } from '@/contracts/terminal';
import { decodeBrokerFrames, encodeBrokerFrame, type TerminalBrokerMessage } from './broker_protocol';

type BrokerSession = {
  descriptor: TerminalSessionDescriptor;
  socket: Socket;
  frameBuffer: Buffer;
  outputBuffer: Buffer;
  started: boolean;
  startupTimer: NodeJS.Timeout;
  resolveStartup: () => void;
  rejectStartup: (error: Error) => void;
};

export class ElevatedTerminalBroker extends EventEmitter {
  private readonly sessions = new Map<string, BrokerSession>();

  listSessions() { return [...this.sessions.values()].map(({ descriptor }) => ({ ...descriptor })); }

  async createSession(payload: CreateTerminalSessionPayload): Promise<TerminalSessionDescriptor> {
    if (process.platform !== 'win32') throw new Error('管理员终端仅支持 Windows。');
    const sessionId = randomUUID();
    const token = randomUUID();
    const executable = app.isPackaged
      ? path.join(process.resourcesPath, 'guyantools-terminal-broker.exe')
      : path.resolve(app.getAppPath(), '..', 'multi_platform_core', 'target', 'debug', 'guyantools_terminal_broker.exe');
    if (!existsSync(executable)) throw new Error('管理员终端代理缺失，请重新运行桌面开发构建或安装完整版本。');
    const pipeName = `\\\\.\\pipe\\guyantools-terminal-${randomUUID()}`;
    const server = net.createServer();
    const connected = new Promise<Socket>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('管理员终端代理连接超时或 UAC 已取消。')), 120_000);
      server.once('connection', (socket) => { clearTimeout(timer); resolve(socket); });
      server.once('error', (error) => { clearTimeout(timer); reject(error); });
    });
    await new Promise<void>((resolve, reject) => server.listen(pipeName, (error?: Error) => error ? reject(error) : resolve()));
    const ps = `try { Start-Process -FilePath '${executable.replaceAll("'", "''")}' -ArgumentList @('--pipe','${pipeName}','--token','${token}') -WindowStyle Hidden -Verb RunAs; exit 0 } catch { exit 1223 }`;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true });
    const launchResult = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(code === 1223 ? '已取消管理员权限请求。' : `无法启动管理员终端代理（${code ?? 'unknown'}）。`)));
    });
    let socket: Socket;
    try {
      [socket] = await Promise.all([connected, launchResult]);
    } catch (error) {
      server.close();
      throw error;
    }
    server.close();
    const descriptor: TerminalSessionDescriptor = {
      sessionId,
      profileId: payload.profileId ?? '',
      profileLabel: payload.profileLabel ?? payload.command ?? '管理员终端',
      cwd: payload.cwd,
      attachedTarget: payload.attachedTarget ?? 'main',
      status: 'running',
    };
    let resolveStartup!: () => void;
    let rejectStartup!: (error: Error) => void;
    const startup = new Promise<void>((resolve, reject) => {
      resolveStartup = resolve;
      rejectStartup = reject;
    });
    const session: BrokerSession = {
      descriptor,
      socket,
      frameBuffer: Buffer.alloc(0),
      outputBuffer: Buffer.alloc(0),
      started: false,
      startupTimer: setTimeout(() => {
        rejectStartup(new Error('管理员终端已提升，但 PTY 启动超时。'));
      }, 15_000),
      resolveStartup,
      rejectStartup,
    };
    this.sessions.set(sessionId, session);
    socket.on('data', (chunk) => this.consume(sessionId, session, chunk));
    socket.on('error', (error) => {
      if (!session.started) {
        rejectStartup(error);
      } else {
        this.emitEvent({ eventType: 'error', sessionId, message: error.message });
      }
    });
    socket.on('close', () => {
      clearTimeout(session.startupTimer);
      if (!session.started) {
        rejectStartup(new Error('管理员终端代理在 PTY 启动前关闭。'));
      }
      this.sessions.delete(sessionId);
      if (session.started) this.emitEvent({ eventType: 'exit', sessionId, status: 'exited' });
    });
    try {
      socket.write(encodeBrokerFrame({ type: 'hello', token }));
      socket.write(encodeBrokerFrame({
        type: 'create', command: payload.command ?? 'powershell.exe', cwd: payload.cwd,
        args: payload.args, env: payload.env, rows: payload.rows, cols: payload.cols,
        pixelWidth: payload.pixelWidth, pixelHeight: payload.pixelHeight,
      }));
      await startup;
    } catch (error) {
      clearTimeout(session.startupTimer);
      this.sessions.delete(sessionId);
      socket.destroy();
      throw error;
    }
    return descriptor;
  }

  write(sessionId: string, data: string) { this.send(sessionId, { type: 'write', data }); }
  resize(payload: ResizeTerminalSessionPayload) {
    this.send(payload.sessionId, { type: 'resize', rows: payload.rows, cols: payload.cols, pixelWidth: payload.pixelWidth, pixelHeight: payload.pixelHeight });
  }
  kill(sessionId: string) { this.send(sessionId, { type: 'close' }); }
  attach(sessionId: string, target: string) {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`terminal session '${sessionId}' not found`);
    session.descriptor.attachedTarget = target;
    this.emitEvent({ eventType: 'state', sessionId, attachedTarget: target, status: session.descriptor.status });
  }
  getBuffer(sessionId: string) { return this.sessions.get(sessionId)?.outputBuffer.toString('utf8') ?? ''; }
  clearBuffer(sessionId: string) { const session = this.sessions.get(sessionId); if (session) session.outputBuffer = Buffer.alloc(0); }

  private send(sessionId: string, message: TerminalBrokerMessage) {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`terminal session '${sessionId}' not found`);
    session.socket.write(encodeBrokerFrame(message));
  }

  private consume(sessionId: string, session: BrokerSession, chunk: Buffer) {
    try {
      const decoded = decodeBrokerFrames(Buffer.concat([session.frameBuffer, chunk]));
      session.frameBuffer = decoded.rest;
      for (const message of decoded.messages) {
        if (message.type === 'data') {
          session.outputBuffer = Buffer.concat([session.outputBuffer, Buffer.from(message.data)]);
          if (session.outputBuffer.length > 2_000_000) session.outputBuffer = session.outputBuffer.subarray(session.outputBuffer.length - 2_000_000);
          this.emitEvent({ eventType: 'data', sessionId, data: message.data });
        } else if (message.type === 'state') {
          session.descriptor.status = message.status;
          session.descriptor.processId = message.processId;
          if (message.status === 'running' && !session.started) {
            session.started = true;
            clearTimeout(session.startupTimer);
            session.resolveStartup();
          }
          this.emitEvent({ eventType: 'state', sessionId, status: message.status, processId: message.processId });
        } else if (message.type === 'exit') {
          this.emitEvent({ eventType: 'exit', sessionId, status: 'exited', exitCode: message.exitCode, signal: message.signal });
        } else if (message.type === 'error') {
          if (!session.started) {
            session.rejectStartup(new Error(`管理员终端 PTY 启动失败：${message.message}`));
            session.socket.end();
          } else {
            this.emitEvent({ eventType: 'error', sessionId, message: message.message });
          }
        }
      }
    } catch (error) {
      this.emitEvent({ eventType: 'error', sessionId, message: error instanceof Error ? error.message : String(error) });
      session.socket.destroy();
    }
  }

  private emitEvent(event: TerminalEventEnvelope) { this.emit('event', event); }
}