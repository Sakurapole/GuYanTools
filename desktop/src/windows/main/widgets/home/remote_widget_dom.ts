import {
  remoteComponentCall,
  remoteComponentProperty,
  type RemoteComponentInvocation,
  type RemoteData,
  type RemoteHostApi,
  type RemoteTree,
  type RemoteNode,
} from '@guyantools/plugin-sdk';
import { remoteWidgetAssets } from './remote_widget_assets';
import { motionBinding, type MotionHost } from './motion/binding';
import { remoteWidgetInput } from './remote_widget_input';
import { remoteWidgetOverlays } from './remote_widget_overlays';
import {
  createRemoteComponent,
  getRemoteComponentTag,
  remoteComponentChildren,
  remoteSelectSlots,
  updateRemoteComponent,
} from './remote_widget_components';

// Existing Remote UI pages can continue to use semantic HTML controls.
const mapped = new Map(
  Object.entries({
    'gt-button': 'button',
    'gt-icon-button': 'button',
    'gt-input': 'input',
    'gt-textarea': 'textarea',
    'gt-slider': 'input',
    'gt-switch': 'input',
    'gt-checkbox': 'input',
    'gt-progress': 'progress',
    'gt-image': 'img',
    'gt-select': 'select',
    'gt-tabs': 'select',
    'gt-scrollbar': 'div',
    'gt-badge': 'span',
    'gt-tag': 'span',
    'gt-card': 'section',
    'gt-icon': 'span',
  })
);
const svg = new Set([
  'svg',
  'path',
  'circle',
  'rect',
  'line',
  'polyline',
  'polygon',
  'g',
  'text',
  'title',
]);
const bool = new Set([
  'disabled',
  'checked',
  'readonly',
  'hidden',
  'required',
  'multiple',
  'selected',
  'active',
  'block',
]);
function normalize(node: RemoteNode, component?: string) {
  const props = node.props;
  if (!props || (!node.tag.startsWith('gt-') && !('progress-rate' in props))) return node;
  const mappedProps = { ...props };
  if (props['progress-rate'] !== undefined) mappedProps.progressRate = props['progress-rate'];
  const model = props.modelValue ?? props['model-value'];
  if (model !== undefined && (!component || !remoteComponentProperty(component, 'modelValue')))
    mappedProps[typeof model === 'boolean' ? 'checked' : 'value'] = model;
  if (props.label !== undefined && component !== 'gt-tag-chip')
    mappedProps['aria-label'] ??= props.label;
  if (node.tag.startsWith('gt-') && !component) delete mappedProps.type;
  return { ...node, props: mappedProps };
}

function create(tag: string): Node {
  if (tag === '#text') return document.createTextNode('');
  if (tag === '#comment') return document.createComment('');
  if (svg.has(tag)) return document.createElementNS('http://www.w3.org/2000/svg', tag);
  const el = document.createElement(mapped.get(tag) ?? tag);
  if (el instanceof HTMLButtonElement) el.type = 'button';
  if (el instanceof HTMLImageElement) el.draggable = false;
  if (tag === 'gt-slider') el.setAttribute('type', 'range');
  if (tag === 'gt-checkbox' || tag === 'gt-switch') el.setAttribute('type', 'checkbox');
  if (tag === 'gt-switch') el.setAttribute('role', 'switch');
  return el;
}

function attribute(el: Element, key: string, value?: RemoteData) {
  if (
    key === 'progressRate' ||
    key === 'src' ||
    key === 'href' ||
    (value !== null && typeof value === 'object') ||
    (key === 'value' && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement))
  )
    return;
  if (key === 'readOnly') key = 'readonly';
  if (bool.has(key)) {
    const on = value !== undefined && value !== false && value !== 'false';
    el.toggleAttribute(key, on);
    if (key === 'checked' && el instanceof HTMLInputElement) el.checked = on;
  } else if (value === undefined) el.removeAttribute(key);
  else el.setAttribute(key, String(value));
}

export function remoteWidgetDom(
  root: ShadowRoot,
  api: RemoteHostApi & Partial<MotionHost>,
  session: string,
  dispatch: Parameters<typeof remoteWidgetInput>[2],
  headerAction?: ShadowRoot
) {
  const assets = remoteWidgetAssets(api, session);
  const nodes = new WeakMap<Node, RemoteNode>();
  const componentTags = new WeakMap<Node, string>();
  const componentStyles = new WeakMap<Element, CSSStyleDeclaration>();
  const logicalParents = new WeakMap<Node, Node>();
  const input = remoteWidgetInput(
    root,
    nodes,
    dispatch,
    (element) => componentTags.has(element),
    (node) =>
      void api.runRemoteWidgetComponentAction?.(session, node.id, 'open-link').catch(() => {})
  );
  const overlays = remoteWidgetOverlays(root, input.listen);
  const motion = motionBinding(api, session, (el, status) =>
    input.emitComponent(el, 'gt-change', status)
  );
  const stopHeaderInput = headerAction && input.listen(headerAction);
  const headerHost = headerAction?.host as HTMLElement | undefined;
  let elements = new Map<number, Node>();
  let interactive = false;
  const style = document.createElement('style');
  const base = document.createElement('style');
  base.textContent = `:focus-visible {outline: 2px solid currentColor !important; outline-offset: -2px !important}
    :host([data-paused]) *, :host([data-paused]) *::before, :host([data-paused]) *::after {animation-play-state:paused!important}`;
  root.append(base, style);

  function render(tree: RemoteTree, rebind = false) {
    const surface =
      tree.root.props?.style === 'display:contents' && tree.root.children?.length === 1
        ? tree.root.children[0]
        : tree.root;
    // Only project one direct, icon-only control into a host-provided header.
    const headerActionId =
      headerAction &&
      surface.children?.find(
        (child) =>
          child.tag === 'gt-icon-button' &&
          child.props?.['data-widget-header-action'] === 'true' &&
          (child.props.label === undefined || child.props.label === '')
      )?.id;
    // A new context can renumber every node. Keep the same surface root when
    // its tag still matches, without letting a child reuse that element twice.
    const oldRoot = style.nextSibling;
    const retained = new Map<number, Node>();
    if (rebind && oldRoot && nodes.get(oldRoot)?.tag === tree.root.tag) {
      retained.set(tree.root.id, oldRoot);
      const component = tree.root.children?.[0];
      if (
        tree.root.props?.style === 'display:contents' &&
        tree.root.children?.length === 1 &&
        oldRoot.firstChild &&
        nodes.get(oldRoot.firstChild)?.tag === component.tag
      )
        retained.set(component.id, oldRoot.firstChild);
    }
    const reused = new Set(retained.values());
    const next = new Map<number, Node>();
    const optionChanges: HTMLGtSelectElement[] = [];
    // Reconcile in preorder so a moved child can be detached from an old
    // ancestor without removing the subtree still needed by a later sibling.
    function place(
      node: RemoteNode,
      parent: Node,
      before: Node | null,
      inheritedComponents = false,
      logicalParent = parent
    ) {
      const useComponents =
        inheritedComponents || node.props?.['data-ui-components'] === 'guyantools';
      const component =
        node.id === headerActionId || useComponents || !mapped.has(node.tag)
          ? getRemoteComponentTag(node.tag)
          : undefined;
      node = normalize(node, component);
      const existing = rebind ? retained.get(node.id) : elements.get(node.id);
      const sameElement =
        existing &&
        nodes.get(existing)?.tag === node.tag &&
        componentTags.get(existing) === component;
      const el = sameElement
        ? existing
        : component
          ? createRemoteComponent(component)
          : create(node.tag);
      const prev = nodes.get(el);
      next.set(node.id, el);
      nodes.set(el, node);
      if (component) componentTags.set(el, component);
      const retainedOption =
        sameElement &&
        logicalParent instanceof HTMLElement &&
        logicalParent.localName === 'gt-select' &&
        logicalParents.get(el) === logicalParent &&
        typeof node.props?.slot === 'string' &&
        node.props.slot.startsWith('option-') &&
        node.props.slot === prev?.props?.slot &&
        overlays.owns(el);
      logicalParents.set(el, logicalParent);
      if (el !== before && !retainedOption) {
        if (
          el.isConnected &&
          parent instanceof Element &&
          'moveBefore' in parent &&
          typeof parent.moveBefore === 'function'
        )
          parent.moveBefore(el, before);
        else parent.insertBefore(el, before);
      }
      if (!(el instanceof Element)) {
        if (node.text !== prev?.text) el.nodeValue = node.text ?? '';
        return el;
      }
      if (
        logicalParent instanceof HTMLElement &&
        logicalParent.localName === 'gt-select' &&
        typeof node.props?.slot === 'string' &&
        node.props.slot.startsWith('option-')
      )
        el.setAttribute('data-remote-ui-content', '');
      const keys = new Set([...Object.keys(prev?.props ?? {}), ...Object.keys(node.props ?? {})]);
      for (const key of keys) {
        const before = prev?.props?.[key];
        const after = node.props?.[key];
        if (after === before) continue;
        if (component && key === 'class') {
          const previousClasses = String(before ?? '')
            .split(/\s+/)
            .filter(Boolean);
          const nextClasses = String(after ?? '')
            .split(/\s+/)
            .filter(Boolean);
          el.classList.remove(...previousClasses.filter((name) => !nextClasses.includes(name)));
          el.classList.add(...nextClasses.filter((name) => !previousClasses.includes(name)));
        } else if (component && key === 'style') {
          const previousStyle = componentStyles.get(el);
          const nextStyle = document.createElement('span').style;
          nextStyle.cssText = String(after ?? '');
          const targetStyle = (el as HTMLElement).style;
          for (const property of Array.from(previousStyle ?? [])) {
            if (!nextStyle.getPropertyValue(property)) targetStyle.removeProperty(property);
          }
          for (const property of Array.from(nextStyle)) {
            targetStyle.setProperty(
              property,
              nextStyle.getPropertyValue(property),
              nextStyle.getPropertyPriority(property)
            );
          }
          componentStyles.set(el, nextStyle);
        } else if (!(
          component &&
          remoteComponentProperty(component, key) &&
          !key.startsWith('aria-')
        )) {
          attribute(el, key, after);
        }
      }
      if (el instanceof HTMLImageElement) assets.set(el, node.props?.src as string | undefined);
      if (el instanceof HTMLElement && node.tag === 'gt-motion-canvas')
        motion.attach(el, node, prev);
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
        input.update(el, node, prev);
      const children = component
        ? remoteComponentChildren(component, node.children)
        : node.children;
      const targets = overlays.targets(el);
      if (children?.length) {
        if (prev?.text !== undefined && !prev.children?.length) el.textContent = '';
        const cursors = new Map<Node, Node | null>();
        for (const item of children) {
          const slot = item.props?.slot;
          const container =
            headerAction && item.id === headerActionId
              ? headerAction
              : targets
                ? slot === 'header'
                  ? targets.header
                  : slot === 'footer'
                    ? targets.footer
                    : targets.body
                : el;
          const cursor = cursors.has(container) ? cursors.get(container)! : container.firstChild;
          const child = place(item, container, cursor, useComponents, el);
          cursors.set(container, child.parentNode === container ? child.nextSibling : cursor);
        }
      } else if (prev?.text !== node.text || prev?.children?.length) {
        (targets?.body ?? el).textContent = node.text ?? '';
      }
      if (el instanceof HTMLSelectElement && node.props?.value !== undefined)
        el.value = String(node.props.value);
      if (component && el instanceof HTMLElement)
        updateRemoteComponent(el, node, prev, input.isComposing(el));
      if (component === 'gt-select' && prev && remoteSelectSlots(node) !== remoteSelectSlots(prev))
        optionChanges.push(el as HTMLGtSelectElement);
      return el;
    }
    if (tree.css !== style.textContent) style.textContent = tree.css;
    overlays.style(tree.css);
    place(tree.root, root, style.nextSibling);
    for (const [id, el] of elements) {
      if (next.get(id) === el || reused.has(el)) continue;
      if (el instanceof HTMLImageElement) assets.set(el);
      if (el instanceof Element) input.remove(el);
      if (el instanceof HTMLElement) motion.remove(el);
      el.parentNode?.removeChild(el);
      nodes.delete(el);
    }
    elements = next;
    if (headerHost) headerHost.hidden = headerActionId === undefined;
    for (const select of optionChanges) select.options = [...select.options];
    for (const el of elements.values()) {
      if (!(el instanceof HTMLElement) || componentTags.get(el) !== 'gt-tooltip') continue;
      const anchorId = Number(nodes.get(el)?.props?.anchor);
      const anchor = Number.isSafeInteger(anchorId) ? elements.get(anchorId) : undefined;
      const tooltip = el as HTMLGtTooltipElement;
      const nextAnchor = anchor instanceof HTMLElement && anchor !== tooltip ? anchor : undefined;
      if (tooltip.anchor !== nextAnchor) tooltip.anchor = nextAnchor;
    }
  }
  async function invoke(call: RemoteComponentInvocation) {
    const target = elements.get(call.nodeId);
    if (
      !interactive ||
      !(target instanceof HTMLElement) ||
      !target.isConnected ||
      (!componentTags.has(target) && target.localName !== 'gt-motion-canvas') ||
      target.closest('[disabled], [aria-disabled="true"]') ||
      !remoteComponentCall(target.localName, call.name, call.args)
    )
      return;
    if (target.localName === 'gt-motion-canvas') {
      motion.invoke(target, call);
      return;
    }
    if (target.localName === 'gt-file-input' && call.name === 'open') {
      const bindingId = nodes.get(target)?.events?.['gt-change'];
      const current = () =>
        bindingId !== undefined &&
        elements.get(call.nodeId) === target &&
        nodes.get(target)?.events?.['gt-change'] === bindingId;
      try {
        const result = await api.runRemoteWidgetComponentAction?.(
          session,
          call.nodeId,
          'pick-files'
        );
        if (current())
          input.emitComponent(target, 'gt-change', result ?? { files: [], error: 'unavailable' });
      } catch (error) {
        if (current())
          input.emitComponent(target, 'gt-change', {
            files: [],
            error: /denied|permission/i.test(String(error)) ? 'denied' : 'unavailable',
          });
      }
      return;
    }
    if (target.localName === 'gt-file-input' && call.name === 'clear') {
      input.emitComponent(target, 'gt-change', { files: [] });
      return;
    }
    const method = (target as unknown as Record<string, unknown>)[call.name];
    if (typeof method === 'function') await method.call(target, call.args);
  }
  return {
    render,
    invoke,
    clear() {
      motion.dispose();
      for (const el of elements.values()) {
        if (el instanceof Element) input.remove(el);
        nodes.delete(el);
      }
      assets.dispose();
      elements.clear();
      style.textContent = '';
      root.replaceChildren(base, style);
      headerAction?.replaceChildren();
      if (headerHost) headerHost.hidden = true;
      overlays.clear();
    },
    state(visible: boolean, enabled: boolean, showOverlays = enabled) {
      interactive = visible && enabled;
      root.host.toggleAttribute('data-paused', !visible);
      if (visible && showOverlays) overlays.state(true);
      input.state(visible, enabled);
      motion.state(visible, enabled);
      if (headerHost) headerHost.inert = !interactive;
      if (!visible || !showOverlays) overlays.state(false);
      if (!enabled) {
        // The listbox is in the shared overlay layer, outside this inert root.
        for (const el of elements.values()) {
          if (componentTags.get(el) === 'gt-select')
            void (el as HTMLGtSelectElement).closeOptions();
        }
      }
    },
    dispose() {
      motion.dispose();
      stopHeaderInput?.();
      input.dispose();
      assets.dispose();
      elements.clear();
      root.replaceChildren();
      headerAction?.replaceChildren();
      if (headerHost) headerHost.hidden = true;
      overlays.clear();
    },
  };
}
