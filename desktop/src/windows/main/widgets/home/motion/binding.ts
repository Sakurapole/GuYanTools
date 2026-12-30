import type { MotionStatus, RemoteComponentInvocation, RemoteNode } from '@guyantools/plugin-sdk';
import type { MotionProjectAccess } from '../../../../../contracts/splash';
import type { MotionSurface } from './surface';

export type MotionHost = {
  motionProject: MotionProjectAccess;
  motionDirty: (dirty: boolean) => void;
};

// Only the main-window page transport includes this capability. The plugin never gets
// a reference to a DOM element, the binary transport or an executable callback.
export function motionBinding(
  api: Partial<MotionHost>,
  sessionId: string,
  notify: (element: HTMLElement, status: MotionStatus) => boolean
) {
  let element: HTMLElement | undefined;
  let surface: MotionSurface | undefined;
  let pending: RemoteNode | undefined;
  let visible = true,
    interactive = false;
  let gestures: AbortController | undefined;
  let intent: { action: string; expires: number } | undefined;
  function observeActions(el: HTMLElement) {
    gestures = new AbortController();
    el.getRootNode().addEventListener(
      'click',
      (event) => {
        if (!event.isTrusted || !visible || !interactive) return;
        const control = event
          .composedPath()
          .find((item): item is HTMLButtonElement => item instanceof HTMLButtonElement);
        const action = control?.dataset.motionAction;
        intent =
          control && !control.disabled && action && control.getRootNode() === el.getRootNode()
            ? { action, expires: performance.now() + 2000 }
            : undefined;
      },
      { capture: true, signal: gestures.signal }
    );
  }
  function dispose() {
    gestures?.abort();
    gestures = undefined;
    intent = undefined;
    element = undefined;
    pending = undefined;
    surface?.destroy();
    surface = undefined;
  }
  function attach(el: HTMLElement, node: RemoteNode, prev?: RemoteNode) {
    const access = api.motionProject;
    if (!access) throw new Error('Unsupported motion canvas');
    if (el !== element) {
      dispose();
      element = el;
      pending = node;
      void import('./surface')
        .then(({ MotionSurface }) => {
          if (element !== el || !pending) return;
          observeActions(el);
          surface = new MotionSurface(
            el,
            pending,
            (request) => access(sessionId, node.id, request),
            (status) => notify(el, status),
            (dirty) => api.motionDirty?.(dirty)
          );
          surface.state(visible, interactive);
          void surface.init();
        })
        .catch(() => {
          if (el === element) el.textContent = '媒体预览无法加载，请重新打开页面。';
        });
    } else if (!surface) pending = node;
    else if (JSON.stringify(prev?.props?.settings) !== JSON.stringify(node.props?.settings))
      surface.configure(node);
  }
  return {
    attach,
    remove(el: HTMLElement) {
      if (el === element) dispose();
    },
    invoke(el: HTMLElement, call: RemoteComponentInvocation) {
      if (el !== element || !visible || !interactive || !surface) return;
      // A remote instruction alone must never save, open a picker or enter fullscreen.
      if (['save', 'exportFile', 'importFile', 'preview', 'fullscreen'].includes(call.name)) {
        const expected =
          call.name === 'exportFile' ? call.name + ':' + String(call.args) : call.name;
        if (intent?.action !== expected || performance.now() > intent.expires) return;
        intent = undefined;
      }
      void surface.invoke(call.name, call.args);
    },
    state(v: boolean, i: boolean) {
      visible = v;
      interactive = i;
      if (!v || !i) intent = undefined;
      surface?.state(v, i);
    },
    dispose,
  };
}
