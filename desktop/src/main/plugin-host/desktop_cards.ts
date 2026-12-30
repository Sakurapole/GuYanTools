import { randomUUID } from 'node:crypto';
import {
  isDesktopCardView,
  isDesktopRequest,
  managesDesktopInstances,
  type PluginDesktopCardContext,
  type PluginDesktopCardView,
  type PluginDesktopChange,
  type PluginDesktopInstance,
  type PluginDesktopRequest,
  type PluginDesktopWidgetContribution,
} from '@guyantools/plugin-sdk';
import type { NativeRuntimeHandle } from '@/main/native-runtime/manager';
import type { DesktopWindows } from './desktop_windows';

export interface CardProvider {
  pluginId: string;
  pluginName: string;
  installedAt: string;
  contribution: PluginDesktopWidgetContribution;
}
type Engine = Pick<NativeRuntimeHandle, 'invoke' | 'generation'>;
interface Options {
  engine(): Engine | undefined;
  providers(): CardProvider[];
  workspace(): string;
  authorized(pluginId: string, manage: boolean): boolean;
  changed(pluginId: string, change: PluginDesktopChange): void;
  execute(
    owner: CardProvider,
    commandId: string,
    payload: PluginDesktopCardContext,
    signal: AbortSignal
  ): Promise<unknown>;
  web: Pick<DesktopWindows, 'manage' | 'instances' | 'refreshInstance' | 'updateInstance'>;
}
interface State {
  owner: CardProvider;
  instance: PluginDesktopInstance;
  pending?: AbortController;
  action?: boolean;
  timer?: NodeJS.Timeout;
  revision: number;
  lastPush?: number;
}
interface Report {
  epoch: string;
  seq: number;
  instances: Array<{ key: string; installedAt: string; instance: PluginDesktopInstance }>;
  action?: { instanceId: string; id: string };
  error?: string;
}
const keyOf = (owner: CardProvider) => owner.pluginId + '/' + owner.contribution.id;
const unavailable = () => new Error('DESKTOP_INSTANCE_UNAVAILABLE');
const invalid = () => new Error('DESKTOP_INPUT_INVALID');

/** The only adapter between trusted native layout ownership and plugin commands.
 * No caller-supplied plugin ID, command name, HWND or path enters this protocol.
 */
export class DesktopCards {
  private engine?: Engine;
  private epoch = '';
  private workspace = '';
  private signature = '';
  private owners = new Map<string, CardProvider>();
  private states = new Map<string, State>();
  private seq = -1;
  private refreshCatalog?: Promise<void>;
  private retry?: NodeJS.Timeout;
  private disposed = false;

  constructor(private readonly options: Options) {}

  private stop(state: State) {
    clearTimeout(state.timer);
    state.timer = undefined;
    state.pending?.abort();
    state.pending = undefined;
    state.action = false;
    state.revision++;
  }
  private signal(state: State, kind: PluginDesktopChange['kind']) {
    const { widgetId, instanceId } = state.instance;
    this.options.changed(state.owner.pluginId, { widgetId, instanceId, kind });
  }
  clear() {
    clearTimeout(this.retry);
    for (const state of this.states.values()) this.stop(state);
    this.states.clear();
    this.workspace = '';
    this.owners.clear();
    this.seq = -1;
    this.engine = undefined;
    this.signature = '';
    this.epoch = '';
    this.refreshCatalog = undefined;
  }
  dispose() {
    this.disposed = true;
    this.clear();
  }

  /** Replace the catalog when the installation/permission/workspace set changes.
   * Old callbacks and replies are invalid immediately, before the pipe round trip.
   */
  sync(force = false) {
    if (this.disposed) return Promise.resolve();
    const engine = this.options.engine();
    if (!engine) {
      this.clear();
      return Promise.resolve();
    }
    const workspace = this.options.workspace();
    const owners = this.options.providers().filter((o) => o.contribution.render === 'card');
    const signature = JSON.stringify([workspace, owners]);
    if (!force && this.engine === engine && this.signature === signature)
      return this.refreshCatalog ?? Promise.resolve();
    // A change to one provider must not reload all the others, invalidate their
    // editor drafts or reset their sampling timers.
    if (force || this.engine !== engine || this.workspace !== workspace || !this.signature)
      this.clear();
    const next = new Map<string, CardProvider>();
    for (const provider of owners) {
      const key = keyOf(provider);
      const previous = this.owners.get(key);
      next.set(
        key,
        previous && JSON.stringify(previous) === JSON.stringify(provider) ? previous : provider
      );
    }
    const preserve: string[] = [];
    for (const [instanceId, state] of this.states) {
      if (next.get(keyOf(state.owner)) === state.owner) {
        preserve.push(instanceId);
      } else {
        this.stop(state);
        this.states.delete(instanceId);
      }
    }
    this.seq = -1;
    this.workspace = workspace;
    this.engine = engine;
    this.signature = signature;
    this.epoch = randomUUID();
    this.owners = next;
    const epoch = this.epoch;
    const providers = owners.map((o) => ({
      key: keyOf(o),
      pluginName: o.pluginName,
      installedAt: o.installedAt,
      widget: o.contribution,
    }));
    this.refreshCatalog = this.invoke({ op: 'catalog', workspace, providers, preserve })
      .then(() => {})
      .catch((error) => {
        if (this.epoch !== epoch || this.disposed) return;
        this.signature = '';
        this.retry = setTimeout(() => {
          void this.sync();
        }, 1500);
        this.retry.unref?.();
        console.warn('[desktop] 组件目录同步失败', String(error));
      });
    return this.refreshCatalog;
  }
  private async invoke(input: Record<string, unknown>) {
    const engine = this.engine,
      epoch = this.epoch;
    if (!engine || !epoch || engine !== this.options.engine()) throw unavailable();
    const value = (await engine.invoke(
      'runtime.command.invoke',
      {
        commandId: 'desktop.cards.v1',
        awaitResult: true,
        payload: { ...input, epoch },
      },
      5000
    )) as Report;
    if (engine !== this.options.engine() || epoch !== this.epoch) throw unavailable();
    if (value?.error) throw new Error(value.error);
    if (value?.epoch !== epoch) throw unavailable();
    if (value.instances) this.receive(engine.generation, value);
    return value;
  }

  /** Called only for the authenticated desktop engine, never by an extension. */
  receive(generation: number, report: Report) {
    if (
      !this.engine ||
      this.engine.generation !== generation ||
      this.options.engine() !== this.engine ||
      this.workspace !== this.options.workspace() ||
      !report ||
      report.epoch !== this.epoch ||
      !Number.isSafeInteger(report.seq) ||
      report.seq <= this.seq ||
      !Array.isArray(report.instances) ||
      report.instances.length > 12
    )
      return false;
    const seen = new Set<string>();
    for (const row of report.instances) {
      if (!row) return false;
      const { key, installedAt, instance } = row;
      const owner = this.owners.get(key);
      if (
        !owner ||
        owner.installedAt !== installedAt ||
        !instance ||
        instance.render !== 'card' ||
        instance.widgetId !== owner.contribution.id ||
        !isDesktopRequest({ op: 'get', instanceId: instance.instanceId }) ||
        !instance.instanceId.startsWith('card-') ||
        seen.has(instance.instanceId) ||
        typeof instance.active !== 'boolean' ||
        (instance.active && (!instance.visible || instance.folded)) ||
        (this.states.has(instance.instanceId) &&
          this.states.get(instance.instanceId)?.owner !== owner)
      )
        return false;
      seen.add(instance.instanceId);
    }
    this.seq = report.seq;
    for (const [id, state] of this.states) {
      if (seen.has(id)) continue;
      this.stop(state);
      this.states.delete(id);
      this.signal(state, 'removed');
    }
    for (const { key, instance } of report.instances) {
      const owner = this.owners.get(key)!;
      const prior = this.states.get(instance.instanceId);
      if (prior && JSON.stringify(prior.instance) === JSON.stringify(instance)) continue;
      if (prior) this.stop(prior);
      const state: State = { owner, instance, revision: 0, lastPush: prior?.lastPush };
      this.states.set(instance.instanceId, state);
      this.signal(state, prior ? 'updated' : 'created');
      if (instance.active && owner.contribution.dataCommandId) this.schedule(state, 0);
    }
    if (report.action) {
      const { instanceId, id } = report.action;
      const state = this.states.get(instanceId);
      if (
        !state ||
        !this.live(state) ||
        state.action ||
        !state.owner.contribution.actionId ||
        !state.owner.contribution.card?.actions?.some((a) => a.id === id)
      )
        return false;
      // An explicit button press supersedes a running background sample. Never
      // let the cancelled sample overwrite its result or strand a busy button.
      if (state.pending) this.stop(state);
      void this.run(state, id);
    }
    return true;
  }

  private live(state: State) {
    return (
      this.workspace === this.options.workspace() &&
      !!state.instance.active &&
      this.states.get(state.instance.instanceId) === state &&
      this.options.engine() === this.engine &&
      this.options.authorized(state.owner.pluginId, false)
    );
  }
  private schedule(state: State, delay: number) {
    clearTimeout(state.timer);
    if (!this.live(state) || !state.owner.contribution.dataCommandId) return;
    state.timer = setTimeout(() => {
      state.timer = undefined;
      void this.run(state);
    }, delay);
    state.timer.unref?.();
  }
  private async render(state: State, view: PluginDesktopCardView) {
    if (!this.live(state)) throw unavailable();
    const { instanceId } = state.instance;
    const revision = ++state.revision;
    const epoch = this.epoch;
    try {
      await this.invoke({ op: 'render', instanceId, view, busy: false });
    } catch (error) {
      // A provider may have survived a concurrent catalog update. Only resend
      // the bounded view, never repeat a command with external side effects.
      if (this.epoch === epoch || !this.live(state) || state.revision !== revision) throw error;
      await this.invoke({ op: 'render', instanceId, view, busy: false });
    }
    if (!this.live(state) || state.revision !== revision) return;
    if (view.refreshAfterMs) this.schedule(state, view.refreshAfterMs);
  }
  private async run(state: State, action?: string) {
    if (!this.live(state) || state.pending) return;
    const { contribution } = state.owner;
    const command = action ? contribution.actionId : contribution.dataCommandId;
    if (!command) return;
    clearTimeout(state.timer);
    const pending = new AbortController();
    state.pending = pending;
    state.action = !!action;
    try {
      // The engine has already disabled the buttons on the user's click.
      // Keep its last view in place until this command has a result.
      if (!this.live(state) || pending.signal.aborted) return;
      const payload: PluginDesktopCardContext = {
        ...state.instance,
        trigger: action ? 'action' : 'load',
        ...(action ? { action } : {}),
      };
      const view = await this.options.execute(state.owner, command, payload, pending.signal);
      if (!this.live(state) || pending.signal.aborted) return;
      if (!isDesktopCardView(view)) throw invalid();
      await this.render(state, view);
    } catch {
      if (this.live(state) && !pending.signal.aborted)
        await this.render(state, { message: '组件未返回有效内容，请检查插件状态' }).catch(() => {});
    } finally {
      if (state.pending === pending) {
        state.pending = undefined;
        state.action = false;
      }
    }
  }

  private list(pluginId: string) {
    return [
      ...[...this.states.values()]
        .filter((s) => s.owner.pluginId === pluginId)
        .map((s) => s.instance),
      ...this.options.web.instances(pluginId),
    ];
  }

  async refresh(pluginId: string, widgetId: string, instanceId?: string) {
    if (
      this.disposed ||
      !this.engine ||
      this.options.engine() !== this.engine ||
      this.workspace !== this.options.workspace() ||
      !this.options.authorized(pluginId, false)
    )
      throw unavailable();
    const matches = this.list(pluginId).filter(
      (i) => i.widgetId === widgetId && (instanceId === undefined || instanceId === i.instanceId)
    );
    if (!matches.length) throw unavailable();
    for (const { instanceId, active } of matches) {
      if (!active) continue;
      const state = this.states.get(instanceId);
      if (state) {
        if (!state.owner.contribution.dataCommandId) throw invalid();
        if (!state.pending) this.schedule(state, 100);
      } else this.options.web.refreshInstance(pluginId, instanceId);
    }
  }

  async request(pluginId: string, request: PluginDesktopRequest) {
    if (!isDesktopRequest(request)) throw invalid();
    const manage = managesDesktopInstances(request);
    const workspace = this.options.workspace();
    const engine = this.options.engine();
    const authorized = () =>
      !this.disposed &&
      !!engine &&
      this.options.engine() === engine &&
      workspace === this.options.workspace() &&
      this.options.authorized(pluginId, manage);
    if (!authorized()) throw unavailable();
    // Lifecycle notifications update the catalog. Avoid re-reading and serializing
    // every installed plugin on each publish from an already-connected instance.
    if (this.engine !== engine || this.workspace !== workspace || !this.signature) void this.sync();
    const epoch = this.epoch;
    const valid = () => !!epoch && epoch === this.epoch && authorized();
    await this.refreshCatalog;
    if (!valid() || !this.signature) throw unavailable();
    if (request.op === 'list') return this.list(pluginId);
    if (request.op === 'pin') {
      const key = pluginId + '/' + request.widgetId;
      if (this.owners.has(key)) {
        const result = (await this.invoke({ op: 'pin', key })) as Report & { instanceId: string };
        const instance = this.states.get(result.instanceId);
        if (!valid() || instance?.owner.pluginId !== pluginId) throw unavailable();
        return instance.instance;
      }
      await this.options.web.manage(
        { op: 'add', pluginId, widgetId: request.widgetId },
        undefined,
        valid
      );
      const pin = this.list(pluginId).find((i) => i.widgetId === request.widgetId);
      if (!valid() || !pin) throw unavailable();
      return pin;
    }
    const { instanceId } = request;
    const state = this.states.get(instanceId);
    if (state && state.owner.pluginId !== pluginId) throw unavailable();
    const instance =
      state?.instance ??
      this.options.web.instances(pluginId).find((i) => i.instanceId === instanceId);
    if (!instance) throw unavailable();
    if (request.op === 'get') return instance;
    if (request.op === 'refresh') return this.refresh(pluginId, instance.widgetId, instanceId);
    if (request.op === 'publish') {
      if (!state || state.pending || !this.live(state)) throw unavailable();
      const now = Date.now();
      if (state.lastPush !== undefined && now - state.lastPush < 100)
        throw new Error('DESKTOP_RATE_LIMIT');
      state.lastPush = now;
      clearTimeout(state.timer);
      await this.render(state, request.view);
      if (!valid() || !this.live(state)) throw unavailable();
      return;
    }
    if (request.op === 'unpin') {
      if (state) await this.invoke({ op: 'unpin', instanceId });
      else
        await this.options.web.manage(
          { op: 'remove', pluginId, widgetId: instance.widgetId },
          undefined,
          () =>
            valid() && this.options.web.instances(pluginId).some((i) => i.instanceId === instanceId)
        );
      if (!valid()) throw unavailable();
      return;
    }
    if (request.op !== 'update') throw invalid();
    if (!state) return this.options.web.updateInstance(pluginId, instanceId, request.patch, valid);
    if (instance.locked && request.patch.bounds) throw new Error('DESKTOP_LOCKED');
    if (request.patch.text !== undefined && !state.owner.contribution.card?.textLabel)
      throw invalid();
    await this.invoke({ op: 'update', instanceId, patch: request.patch });
    const updated = this.states.get(instanceId);
    if (!valid() || updated?.owner !== state.owner) throw unavailable();
    return updated.instance;
  }
}
