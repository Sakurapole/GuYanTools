// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { motionBinding } from './binding';
import type { RemoteNode } from '@guyantools/plugin-sdk';
import type { MotionProjectRequest } from '../../../../../contracts/splash';

const media = vi.hoisted(() => ({
  init: vi.fn(),
  destroy: vi.fn(),
  invoke: vi.fn(),
  state: vi.fn(),
  configure: vi.fn(),
  request: undefined as undefined | ((input: MotionProjectRequest) => Promise<unknown>),
}));
vi.mock('./surface', () => ({
  MotionSurface: class {
    constructor(_el: HTMLElement, _node: RemoteNode, request: typeof media.request) {
      media.request = request;
    }
    init = media.init;
    destroy = media.destroy;
    invoke = media.invoke;
    state = media.state;
    configure = media.configure;
  },
}));
const node: RemoteNode = { id: 2, tag: 'gt-motion-canvas' };
function setup() {
  const host = document.body.appendChild(document.createElement('div'));
  const root = host.attachShadow({ mode: 'open' });
  const el = root.appendChild(document.createElement(node.tag));
  const button = root.appendChild(document.createElement('button'));
  button.dataset.motionAction = 'save';
  const access = vi.fn(async () => true);
  const binding = motionBinding({ motionProject: access }, 'studio-session', () => true);
  binding.state(true, true);
  binding.attach(el, node);
  return { el, button, access, binding };
}
afterEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
  media.request = undefined;
});
describe('media primitive in the main renderer', () => {
  it('binds transport to the session and node, and restricts privileged calls to real user actions', async () => {
    const { binding, access, el, button } = setup();
    await vi.waitFor(() => expect(media.init).toHaveBeenCalledOnce());
    await media.request?.({ action: 'read' });
    expect(access).toHaveBeenCalledWith('studio-session', 2, { action: 'read' });
    const call = (name: string) => binding.invoke(el, { op: 'invoke', nodeId: 2, name });
    button.click();
    for (const name of ['save', 'importFile', 'exportFile', 'preview', 'fullscreen']) call(name);
    expect(media.invoke).not.toHaveBeenCalled();
    call('replay');
    expect(media.invoke).toHaveBeenCalledExactlyOnceWith('replay', undefined);
    binding.state(false, false);
    call('toggle');
    expect(media.invoke).toHaveBeenCalledOnce();
    binding.remove(el);
    binding.dispose();
    expect(media.destroy).toHaveBeenCalledOnce();
  });
  it('does not initialize a page that closed during the lazy import', async () => {
    const { binding, access } = setup();
    binding.dispose();
    await vi.dynamicImportSettled();
    expect(media.init).not.toHaveBeenCalled();
    expect(access).not.toHaveBeenCalled();
  });
  it('cannot be mounted with only the ordinary card API', () => {
    const binding = motionBinding({}, 'card', () => true);
    expect(() => binding.attach(document.createElement(node.tag), node)).toThrow(/Unsupported/);
  });
});
