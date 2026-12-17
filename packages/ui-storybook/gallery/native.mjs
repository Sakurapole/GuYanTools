import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { generatedStories, kits } from './catalog.mjs';

export function webLink(href) {
  try {
    const url = new URL(href);
    if (['http:', 'https:'].includes(url.protocol)) return url.href;
  } catch {
    return;
  }
}
// Only a click sent by the selected native link may request the OS URL handler.
function openDocumentation(href, onError) {
  const url = webLink(href);
  if (!url) {
    onError('只支持 HTTP 或 HTTPS 链接');
    return;
  }
  const program =
    process.platform === 'win32'
      ? 'explorer.exe'
      : process.platform === 'darwin'
        ? 'open'
        : 'xdg-open';
  const opener = spawn(program, [url], { stdio: 'ignore', windowsHide: true });
  opener.on('error', (e) => onError(e.message));
  opener.unref();
}

const builds = new Map();
export function compile(kit) {
  if (!Object.hasOwn(kits, kit)) throw Error('Unknown renderer');
  if (builds.has(kit)) return builds.get(kit);
  const cwd = fileURLToPath(
    new URL('../../../native_apps/crates/native-ui-kit-' + kit + '/', import.meta.url)
  );
  // Keep examples with the same name out of each other's Cargo output directories.
  const job = new Promise((resolve, reject) => {
    const cargo = spawn(
      'cargo',
      [
        'build',
        '--locked',
        '--example',
        'gallery',
        '--config',
        'profile.dev.debug=0',
        '--message-format=json-render-diagnostics',
        '-j',
        '6',
        '--target-dir',
        process.env.CARGO_TARGET_DIR ? join(process.env.CARGO_TARGET_DIR, kit) : 'target',
      ],
      { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let exe,
      log = '';
    cargo.on('error', reject);
    cargo.stderr.on('data', (chunk) => {
      log = (log + chunk).slice(-2400);
      process.stderr.write(chunk);
    });
    createInterface({ input: cargo.stdout }).on('line', (line) => {
      const info = JSON.parse(line);
      if (info.reason === 'compiler-artifact' && info.target.name === 'gallery' && info.executable)
        exe = info.executable;
    });
    cargo.on('close', (code) =>
      code === 0 && exe ? resolve(exe) : reject(Error(log || 'cargo exit ' + code))
    );
  }).finally(() => builds.delete(kit));
  builds.set(kit, job);
  return job;
}

export class NativeWindows {
  #windows = new Map();
  #notify;
  #compile;
  #story;
  #capturing;
  constructor(notify, build = compile) {
    this.#notify = notify;
    this.#compile = build;
  }
  update(story, except) {
    this.#story = story;
    for (const [kit, session] of this.#windows) {
      if (kit !== except) session.send?.(story);
    }
  }
  action(name, value) {
    for (const session of this.#windows.values()) session.send?.({ type: 'action', name, value });
  }
  async compare(revision) {
    const story = this.#story;
    if (
      process.platform !== 'win32' ||
      this.#capturing ||
      !story ||
      story.revision !== revision ||
      !generatedStories.includes(story.component)
    )
      return;
    const sessions = ['slint', 'gpui', 'wgpu'].map((kit) => this.#windows.get(kit));
    const ready = () =>
      this.#story === story &&
      sessions.every((s) => s?.revision === revision && s.live() && s.pid > 0);
    if (!ready()) return;
    const controller = new AbortController();
    this.#capturing = controller;
    try {
      const { stdout } = await promisify(execFile)(
        join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-File',
          fileURLToPath(new URL('./compare-windows.ps1', import.meta.url)),
          ...sessions.map((s) => String(s.pid)),
        ],
        { windowsHide: true, signal: controller.signal, timeout: 8000, maxBuffer: 2097152 }
      );
      if (ready()) return JSON.parse(stdout);
    } finally {
      this.#capturing = undefined;
    }
  }
  async open(kit) {
    if (this.#windows.has(kit)) return;
    const session = {};
    this.#windows.set(kit, session);
    const live = () => this.#windows.get(kit) === session;
    const status = (state, message, implementation) =>
      this.#notify({
        type: 'status',
        kit,
        state,
        message,
        implementation,
        revision: this.#story?.revision,
      });
    const fail = (error) => {
      if (live()) {
        this.#windows.delete(kit);
        status('error', error.message);
        session.stop?.();
      }
    };
    status('building');
    try {
      const exe = await this.#compile(kit);
      if (!live()) return;
      status('opening');
      const proc = spawn(exe, ['--stdio'], { stdio: ['pipe', 'pipe', 'pipe'] });
      session.pid = proc.pid;
      session.live = live;
      let log = '',
        timeout;
      session.stop = () => {
        if (proc.exitCode !== null || proc.signalCode !== null) return;
        proc.stdin.end('{"type":"shutdown"}\n');
        timeout = setTimeout(() => proc.kill(), 2000);
        timeout.unref();
      };
      proc.once('error', fail);
      proc.stdin.on('error', fail);
      proc.stderr.on('data', (data) => {
        log = (log + data).slice(-2000);
      });
      proc.once('close', (code) => {
        clearTimeout(timeout);
        if (!live()) return;
        this.#windows.delete(kit);
        if (code === 0) status('closed');
        else status('error', log || '进程退出 ' + code);
      });
      session.send = (message) => proc.stdin.write(JSON.stringify(message) + '\n');
      createInterface({ input: proc.stdout }).on('line', (line) => {
        if (!live()) return;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (
          !msg ||
          msg.revision !== this.#story?.revision ||
          msg.component !== this.#story.component
        )
          return;
        if (msg.implementation !== this.#story.implementation) {
          fail(Error('原生窗口未加载所选实现，请检查 Gallery 版本。'));
          return;
        }
        if (msg.type === 'loaded') {
          session.revision = msg.revision;
          status('ready', undefined, msg.implementation);
        }
        if (msg.type === 'event') {
          if (msg.component === 'link' && msg.name === 'gt-click') {
            openDocumentation(this.#story.props.href, (detail) =>
              this.#notify({ ...msg, kit, name: 'link-error', detail })
            );
          }
          if (msg.props && JSON.stringify(msg.props) !== JSON.stringify(this.#story.props))
            this.update({ ...this.#story, props: msg.props }, kit);
          this.#notify({ ...msg, kit });
        }
      });
      if (this.#story) session.send(this.#story);
    } catch (err) {
      fail(err);
    }
  }
  close(kit) {
    this.#capturing?.abort();
    const w = this.#windows.get(kit);
    this.#windows.delete(kit);
    w?.stop?.();
    this.#notify({ type: 'status', kit, state: 'closed' });
  }
  dispose() {
    for (const kit of this.#windows.keys()) this.close(kit);
  }
}
