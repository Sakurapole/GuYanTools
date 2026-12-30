import overlayCss from '@guyantools/ui-core/overlay.css?inline';
import type {
  OverlayContentTargets,
  OverlayScope,
} from '../../../../../../packages/ui-core/src/utils/overlay-scope';

const scopeKey = Symbol.for('guyantools.overlay-scope');

export function remoteWidgetOverlays(root: ShadowRoot, listen: (root: ShadowRoot) => () => void) {
  const targets = new WeakMap<Node, OverlayContentTargets>();
  const style = document.createElement('style');
  let stylesheet = '';
  let host: HTMLElement | undefined;
  let surface: ShadowRoot | undefined;
  let target: HTMLElement | undefined;
  let stop: (() => void) | undefined;
  let enabled = false;
  function applyStyle() {
    const sheet = style.sheet;
    if (!sheet) return;
    if (sheet.cssRules.length) sheet.deleteRule(0);
    if (!stylesheet) return;
    try {
      sheet.insertRule(`@scope ([data-remote-ui-content]) { ${stylesheet} }`);
    } catch {
      // Only a single scoped rule may enter the trusted portal stylesheet.
    }
  }
  const scope: OverlayScope = {
    interactive: () => enabled,
    content(owner, containers) {
      if (!containers) {
        targets.delete(owner);
        return;
      }
      for (const container of Object.values(containers)) container.dataset.remoteUiContent = '';
      targets.set(owner, containers);
    },
    target() {
      if (target) return target;
      host = document.createElement('div');
      host.dataset.remoteUiOverlay = '';
      host.style.cssText =
        'position:fixed;inset:0;pointer-events:none;z-index:var(--gt-z-overlay,1600);isolation:isolate';
      host.hidden = host.inert = !enabled;
      surface = host.attachShadow({ mode: 'open' });
      Reflect.set(surface, scopeKey, scope);
      const base = document.createElement('style');
      base.textContent = overlayCss;
      target = document.createElement('div');
      surface.append(base, style, target);
      stop = listen(surface);
      document.body.append(host);
      applyStyle();
      return target;
    },
  };
  Reflect.set(root, scopeKey, scope);
  return {
    targets: (owner: Node) => targets.get(owner),
    owns(node: Node) {
      return !!surface && node.getRootNode() === surface;
    },
    style(css: string) {
      if (stylesheet === css) return;
      stylesheet = css;
      applyStyle();
    },
    state(interactive: boolean) {
      enabled = interactive;
      if (host) host.hidden = host.inert = !enabled;
    },
    clear() {
      stop?.();
      host?.remove();
      stop = host = surface = target = undefined;
    },
  };
}
