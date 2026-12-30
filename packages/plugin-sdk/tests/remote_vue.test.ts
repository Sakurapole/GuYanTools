import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Vue from 'vue';
import { defineComponent, h, nextTick, onUnmounted, ref } from 'vue';
import { compileTemplate, parse } from 'vue/compiler-sfc';
import { applyRemoteFrame, isRemoteCustomElement, type RemoteTree } from '../src/remote_ui';
import type { RemoteEventType, RemoteFrame, RemoteHostMessage, RemoteNode } from '../src/index';
import { createPluginMock } from '../src/testing';
import { createPluginApi } from '../src/runtime';
import { registerRemoteWidgets, useWidget } from '../src/remote_vue';

const size = { width: 200, height: 100, colSpan: 2, rowSpan: 1 };
const mount = (sessionId = 'a', widgetId = 'demo'): RemoteHostMessage => ({
  type: 'mount',
  version: 1,
  sessionId,
  widgetId,
  instanceId: `card-${sessionId}`,
  pluginId: 'plugin',
  theme: 'dark',
  locale: 'en',
  visible: true,
  interactive: true,
  ...size,
});
const cleanups = new Set<() => void>();
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const stop of cleanups) stop();
  cleanups.clear();
  vi.useRealTimers();
});

function worker(modules: Parameters<typeof registerRemoteWidgets>[1]) {
  const frames: RemoteFrame[] = [];
  const views = new Map<string, RemoteTree>();
  let receive: (message: RemoteHostMessage) => void;
  const unsubscribe = vi.fn();
  const api = createPluginApi(
    async (channel, payload) => {
      if (channel !== 'plugin-runtime:remote-ui:frame')
        throw new Error(`Unexpected call ${channel}`);
      const frame = payload as RemoteFrame;
      if (frame.type !== 'error')
        views.set(frame.sessionId, applyRemoteFrame(views.get(frame.sessionId), frame));
      frames.push(structuredClone(frame));
    },
    (channel, listener) => {
      if (channel !== 'plugin-runtime:remote-ui:message') return () => {};
      receive = listener;
      return unsubscribe;
    }
  );
  const stop = registerRemoteWidgets(api, modules);
  cleanups.add(stop);
  const input = (message: RemoteHostMessage) => receive(message);
  const event = (
    node: RemoteNode,
    name: RemoteEventType,
    sequence: number,
    value?: string | number | boolean
  ) =>
    input({
      type: 'event',
      sessionId: 'a',
      nodeId: node.id,
      bindingId: node.events![name]!,
      name,
      sequence,
      value,
    });
  function tree(index = 0) {
    const frame = frames.at(index);
    if (frame?.type !== 'snapshot') throw new Error(JSON.stringify(frame));
    function all(node: RemoteNode): RemoteNode[] {
      return [node, ...(node.children ?? []).flatMap(all)];
    }
    return all(frame.root);
  }
  return { input, event, frames, tree, views, stop, unsubscribe };
}

function sfc(template: string) {
  const { descriptor } = parse(`<template>${template}</template>`, { filename: 'Card.vue' });
  const { errors, code } = compileTemplate({
    source: descriptor.template!.content,
    filename: 'Card.vue',
    id: 'card',
    compilerOptions: { mode: 'function', isCustomElement: isRemoteCustomElement },
  });
  expect(errors).toEqual([]);
  return new Function('Vue', code)(Vue);
}

const tick = async (ms = 35) => {
  await vi.advanceTimersByTimeAsync(ms);
};

it('round trips a Vue tree binding, custom event and a transient component call', async () => {
  const selected = vi.fn();
  const items = ref([{ id: 'doc', label: 'Document' }]);
  const scroll = ref<{ invoke: (name: string, args: { top: number }) => boolean }>();
  const f = worker({
    demo: () => ({
      default: defineComponent({
        render: sfc(
          '<gt-tree :nodes="items" @gt-select="selected" /><gt-scrollbar ref="scroll" />'
        ),
        setup: () => ({ items, selected, scroll }),
      }),
    }),
  });
  f.input(mount());
  await tick();
  const shown = f.tree().find(({ tag }) => tag === 'gt-tree')!;
  expect(shown.props?.nodes).toEqual([{ id: 'doc', label: 'Document' }]);
  f.input({ type: 'ack', sessionId: 'a', revision: 1 });
  const detail = { node: { id: 'doc', label: 'Document' } };
  f.input({
    type: 'event',
    sessionId: 'a',
    sequence: 1,
    nodeId: shown.id,
    bindingId: shown.events!['gt-select']!,
    name: 'gt-select',
    detail,
  });
  expect(selected).toHaveBeenCalledWith(expect.objectContaining({ detail }));
  items.value = [{ id: 'next', label: 'Next' }];
  expect(scroll.value?.invoke('scrollToPosition', { top: 50 })).toBe(true);
  await tick();
  expect(f.frames.at(-1)).toMatchObject({
    type: 'patch',
    operations: expect.arrayContaining([
      expect.objectContaining({
        op: 'setProperty',
        nodeId: shown.id,
        value: [{ id: 'next', label: 'Next' }],
      }),
      expect.objectContaining({ op: 'invoke', name: 'scrollToPosition', args: { top: 50 } }),
    ]),
  });
  f.input({ type: 'resync', sessionId: 'a', revision: 2 });
  await tick();
  expect(f.frames.at(-1)).toMatchObject({ type: 'snapshot' });
  expect(f.frames.at(-1)).not.toHaveProperty('operations');
});

describe('remote Vue worker', () => {
  it('shares lazy imports, injects reactive context into child components and tears down per session', async () => {
    const unmounted = vi.fn();
    const Child = defineComponent({
      setup() {
        const ctx = useWidget();
        onUnmounted(() => unmounted(ctx.instanceId));
        return () => h('span', `${ctx.instanceId}:${ctx.width}:${ctx.theme}`);
      },
    });
    const demo = vi.fn(async () => ({ default: defineComponent(() => () => h(Child)) }));
    const { input, frames, tree, stop, unsubscribe } = worker({ demo });
    input(mount());
    input(mount());
    input(mount('b'));
    input({ type: 'resize', sessionId: 'a', ...size, width: 210 });
    await tick();
    expect(demo).toHaveBeenCalledTimes(1);
    expect(tree()[0]).toMatchObject({ tag: 'div', props: { style: 'display:contents' } });
    expect(tree()[2].text).toBe('card-a:210:dark');
    expect(tree(1)[2].text).toBe('card-b:200:dark');
    input({ type: 'dispose', sessionId: 'a' });
    input({ type: 'resize', sessionId: 'b', ...size, width: 230 });
    await tick();
    expect(frames).toHaveLength(3);
    expect(frames[2]).toMatchObject({
      sessionId: 'b',
      operations: [{ op: 'setText', value: 'card-b:230:dark' }],
    });
    expect(unmounted.mock.calls).toEqual([['card-a']]);
    stop();
    cleanups.delete(stop);
    expect(unmounted.mock.calls).toEqual([['card-a'], ['card-b']]);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs SFC model directives, separate handlers and key modifiers with serializable props', async () => {
    const seen: unknown[] = [];
    const render = sfc(`
      <section :style="style">
        <input type="range" v-model.number="n" @input="seen.push(n, $event.target.valueAsNumber)"
          @change="seen.push(n, $event.target.value)" :progress-rate="2" />
        <input type="checkbox" v-model="on" @change="seen.push(on, $event.target.checked)" />
        <input v-model="text" @keydown.enter.prevent="seen.push(text)" />
        <span>{{n}}/{{on}}/{{text}}</span>
        <img src="asset:dist/assets/image.png" />
        <svg viewBox="0 0 10 10"><path d="M0 0Z" /></svg>
      </section>`);
    const demo = async () => ({
      css: 'section{display:flex}',
      default: defineComponent({
        render,
        setup: () => ({
          seen,
          n: ref(1),
          on: ref(false),
          text: ref('hello'),
          style: { fontSize: '10px', background: 'url(https://invalid)', '--theme': 'red' },
        }),
      }),
    });
    const { input, event, tree, frames } = worker({ demo });
    input(mount());
    await tick();
    expect(frames[0]).toMatchObject({ css: 'section{display:flex}', revision: 1 });
    const nodes = tree();
    expect(nodes.find((n) => n.tag === 'section')?.props?.style).toBe('font-size:10px;--theme:red');
    expect(nodes.find((n) => n.tag === 'img')?.props?.src).toBe('asset:dist/assets/image.png');
    expect(nodes.find((n) => n.tag === 'path')?.props?.d).toBe('M0 0Z');
    const [range, box, field] = nodes.filter((n) => n.tag === 'input');
    expect(range.props).toEqual({ type: 'range', value: 1, progressRate: 2 });
    event(range, 'input', 1, 9);
    event(range, 'change', 2, 10);
    event(box, 'change', 3, true);
    event(field, 'input', 4, 'world');
    input({
      type: 'event',
      sessionId: 'a',
      nodeId: field.id,
      bindingId: field.events!.keydown!,
      name: 'keydown',
      key: 'Enter',
      sequence: 5,
    });
    await tick();
    expect(seen).toEqual([9, 9, 10, '10', true, true, 'world']);
    expect(frames[1]).toMatchObject({
      type: 'patch',
      operations: expect.arrayContaining([
        {
          op: 'setText',
          nodeId: nodes.find((n) => n.text === '1/false/hello')!.id,
          value: '10/true/world',
        },
      ]),
    });
  });

  it('moves keyed children and patches branches, properties and bindings without replacing stable nodes', async () => {
    const list = ref([1, 2, 3]);
    const show = ref(false);
    const clicked = vi.fn();
    const render = sfc(`<div><button v-for="i in list" :key="i" @click="clicked(i)">{{i}}</button>
      <span v-if="show">new</span></div>`);
    const demo = async () => ({
      default: defineComponent({ render, setup: () => ({ list, show, clicked }) }),
    });
    const { input, event, tree, frames, views } = worker({ demo });
    input(mount());
    await tick();
    const buttons = tree().filter((n) => n.tag === 'button');
    const comment = tree().find((n) => n.tag === '#comment')!;
    list.value = [3, 1, 2];
    show.value = true;
    await tick();
    expect(frames[1]).toMatchObject({
      type: 'patch',
      revision: 2,
      baseRevision: 1,
      operations: expect.arrayContaining([
        expect.objectContaining({ op: 'move', nodeId: buttons[2].id }),
        { op: 'remove', nodeId: comment.id },
        expect.objectContaining({ op: 'insert', node: expect.objectContaining({ tag: 'span' }) }),
      ]),
    });
    const children = views.get('a')!.root.children![0].children!;
    expect(children.filter((node) => node.tag === 'button').map((node) => node.id)).toEqual([
      buttons[2].id,
      buttons[0].id,
      buttons[1].id,
    ]);
    event(buttons[2], 'click', 1);
    event(buttons[2], 'click', 1);
    list.value = [1, 2];
    await nextTick();
    event(buttons[2], 'click', 2);
    expect(clicked.mock.calls).toEqual([[3]]);
  });

  it('decodes static SFC fragments without a DOM and keeps select v-model in sync', async () => {
    const choice = ref('b');
    const render = sfc(`<section>${'<span class="label">A &amp; B</span>'.repeat(6)}
      <select v-model="choice"><option value="a">A</option><option value="b">B</option></select>
    </section>`);
    const { tree, input, event } = worker({
      demo: async () => ({
        default: defineComponent({ render, setup: () => ({ choice }) }),
      }),
    });
    input(mount());
    await tick();
    const nodes = tree();
    expect(nodes.filter((node) => node.text === 'A & B')).toHaveLength(6);
    expect(nodes.find((node) => node.props?.selected)?.props?.value).toBe('b');
    event(
      nodes.find((node) => node.tag === 'select')!,
      'change',
      1,
      'a'
    );
    expect(choice.value).toBe('a');
  });

  it('refreshes callbacks in place and retires removed binding IDs', async () => {
    const hits: number[] = [];
    const version = ref(1);
    const demo = async () => ({
      default: () => {
        const current = version.value;
        return h('button', { onClick: current ? () => hits.push(current) : null });
      },
    });
    const { tree, input, frames, event } = worker({ demo });
    input(mount());
    await tick();
    const button = tree()[1];
    version.value = 2;
    await tick();
    event(button, 'click', 1);
    expect(frames).toHaveLength(1);
    version.value = 0;
    await tick();
    expect(frames[1]).toMatchObject({
      operations: [{ op: 'bind', name: 'click', bindingId: null }],
    });
    input({ type: 'ack', sessionId: 'a', revision: 1 });
    version.value = 3;
    await tick();
    event(button, 'click', 2);
    expect(frames[2]).toMatchObject({
      operations: [{ op: 'bind', bindingId: expect.any(Number) }],
    });
    expect(hits).toEqual([2]);
  });

  it('bounds unacked frames, merges writes and resumes with the latest state without polling', async () => {
    const value = ref(0);
    const clicks = vi.fn();
    const demo = async () => ({
      default: () =>
        h('input', {
          value: value.value,
          onClick: clicks,
          onChange: (e: Event) => {
            value.value = (e.target as HTMLInputElement).valueAsNumber;
          },
        }),
    });
    const { input, frames, event, tree } = worker({ demo });
    input(mount());
    await tick(0);
    const control = tree()[1];
    value.value++;
    await tick(10);
    value.value++;
    await tick(10);
    expect(frames).toHaveLength(1);
    await tick(15);
    expect(frames[1]).toEqual({
      type: 'patch',
      sessionId: 'a',
      revision: 2,
      baseRevision: 1,
      operations: [{ op: 'setProperty', nodeId: control.id, name: 'value', value: 2 }],
    });
    for (let i = 3; i < 10; i++) {
      value.value = i;
      await tick();
    }
    event(control, 'change', 1, 11);
    event(control, 'click', 2);
    event(control, 'click', 3);
    input({ type: 'ack', sessionId: 'a', revision: 123 });
    input({ type: 'ack', sessionId: 'a', revision: 2 });
    await tick();
    expect(frames).toHaveLength(2);
    expect(clicks).toHaveBeenCalledTimes(2);
    input({ type: 'ack', sessionId: 'a', revision: 1 });
    await tick();
    expect(frames[2]).toMatchObject({ revision: 3, baseRevision: 2, operations: [{ value: 11 }] });
    input({ type: 'resync', sessionId: 'a', revision: 1 });
    await tick();
    expect(frames[3]).toMatchObject({ type: 'snapshot', revision: 4 });
    expect(tree(3)[1].props?.value).toBe(11);
    input({ type: 'visibility', sessionId: 'a', visible: false, interactive: false });
    event(control, 'click', 4);
    value.value = 100;
    await tick(500);
    expect(clicks).toHaveBeenCalledTimes(2);
    expect(frames).toHaveLength(4);
    input({ type: 'visibility', sessionId: 'a', visible: true, interactive: true });
    await tick(500);
    expect(tree(4)[1].props?.value).toBe(100);
    expect(frames).toHaveLength(5);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('replaces oversized patches with one snapshot and confines invalid CSS to its session', async () => {
    const text = ref('short');
    const component = () =>
      h(
        'div',
        Array.from({ length: 10 }, () => h('p', text.value))
      );
    const { input, frames, tree } = worker({
      demo: async () => ({ default: component }),
      unsafe: async () => ({ default: component, css: 'p { background: url(https://invalid) }' }),
    });
    input(mount());
    input(mount('b', 'unsafe'));
    await tick();
    expect(frames[1]).toMatchObject({ type: 'error', sessionId: 'b' });
    text.value = 'x'.repeat(7000);
    await tick();
    expect(frames[2]).toMatchObject({ type: 'snapshot', sessionId: 'a', revision: 2 });
    expect(tree(2).filter((node) => node.text === text.value)).toHaveLength(10);
  });

  it('isolates loader and async handler errors and cancels mounts disposed during import', async () => {
    const demo = async () => ({
      default: () =>
        h('button', {
          onClick: async () => {
            throw new Error('handler');
          },
        }),
    });
    const { input, frames, tree, event } = worker({
      demo,
      broken: async () => {
        throw new Error('loader');
      },
    });
    input(mount());
    input(mount('cancelled'));
    input({ type: 'dispose', sessionId: 'cancelled' });
    input(mount('b'));
    await tick();
    input(mount('c', 'broken'));
    await tick();
    event(tree()[1], 'click', 1);
    await tick();
    input({ type: 'resync', sessionId: 'b', revision: 0 });
    await tick();
    expect(frames.slice(2)).toEqual([
      { type: 'error', sessionId: 'c', message: 'loader' },
      { type: 'error', sessionId: 'a', message: 'handler' },
      expect.objectContaining({ type: 'snapshot', sessionId: 'b' }),
    ]);
  });
});

it('synchronizes theme and locale across a mounted component without remounting', async () => {
  const mock = createPluginMock({ pluginId: 'plugin', permissions: ['ui.contribute'] });
  let mounts = 0;
  const stop = registerRemoteWidgets(mock.api, {
    demo: async () => ({
      default: defineComponent({
        setup() {
          mounts++;
          const ctx = useWidget();
          return () => h('p', ctx.theme + ' ' + ctx.locale);
        },
      }),
    }),
  });
  mock.dispatchRemote(mount());
  await vi.waitFor(() => expect(mock.remoteTree('a')).toBeDefined());
  mock.setTheme('light');
  mock.setLocale('fr');
  await vi.waitFor(() => expect(JSON.stringify(mock.remoteTree('a'))).toContain('light fr'));
  expect(mounts).toBe(1);
  stop();
  mock.dispose();
});
