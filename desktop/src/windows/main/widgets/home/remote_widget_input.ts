import {
  REMOTE_COMPONENT_EVENTS,
  remoteComponentDetail,
  type RemoteEvent,
  type RemoteEventType,
  type RemoteNode,
  type RemoteValue,
} from '@guyantools/plugin-sdk';
import { isRemoteTextComponent } from './remote_widget_components';

type Input = HTMLInputElement | HTMLTextAreaElement;
type Dispatch = (event: Omit<RemoteEvent, 'sessionId' | 'sequence' | 'type'>) => void;
const range = (el: Element): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.type === 'range';

function paintRange(el: HTMLInputElement, value: number, timed: boolean) {
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const fill = max > min ? (value - min) / (max - min) : 0;
  el.style.setProperty('--fill', `${100 * Math.min(1, Math.max(0, fill))}%`);
  if (!timed) return;
  const label = `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;
  const time = el.previousElementSibling;
  if (
    time?.localName === 'time' &&
    time.childNodes.length === 1 &&
    time.firstChild?.nodeType === Node.TEXT_NODE &&
    time.firstChild.nodeValue !== label
  )
    time.firstChild.nodeValue = label;
  if (el.getAttribute('aria-valuetext') !== label) el.setAttribute('aria-valuetext', label);
}

export function remoteWidgetInput(
  root: ShadowRoot,
  nodes: WeakMap<Node, RemoteNode>,
  dispatch: Dispatch,
  isPlatformComponent: (element: Element) => boolean,
  openLink: (node: RemoteNode) => void
) {
  const listeners = new AbortController();
  const clocks = new Map<HTMLInputElement, { value: number; rate: number; start: number }>();
  const suspended = new WeakSet<HTMLInputElement>();
  const composing = new Set<Element>();
  const pending = new Map<Element, Parameters<Dispatch>[0]>();
  const pendingScroll = new Map<Element, Parameters<Dispatch>[0]>();
  const roots = new Set([root]);
  // The protocol carries no input acknowledgement. Ignore only recent intermediate
  // echoes for this drag until the final value or an independent correction arrives.
  const released = new WeakMap<HTMLInputElement, { values: Set<number>; until: number }>();
  let gesture:
    | {
        el: HTMLInputElement;
        pointer: number;
        dirty: boolean;
        values: Set<number>;
        finish?: number;
      }
    | undefined;
  let timer: number | undefined;
  let frame = 0;
  let enabled = false;
  let visible = false;
  let restore: HTMLElement | undefined;

  function tick() {
    for (const [el, clock] of clocks) {
      if (gesture?.el === el) continue;
      const value = Math.min(
        Number(el.max || 100),
        clock.value + ((performance.now() - clock.start) * clock.rate) / 1000
      );
      el.value = String(value);
      paintRange(el, value, true);
      if (value >= Number(el.max || 100)) clocks.delete(el);
    }
    schedule();
  }
  function schedule() {
    if (visible && clocks.size) timer ??= window.setInterval(tick, 100);
    else if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }
  function calibrate(el: HTMLInputElement, props: RemoteNode['props']) {
    const rate = Number(props?.progressRate);
    if (rate > 0 && !el.disabled)
      clocks.set(el, { value: el.valueAsNumber, rate, start: performance.now() });
    else clocks.delete(el);
    paintRange(el, el.valueAsNumber, typeof props?.progressRate === 'number');
    schedule();
  }
  function blocked(el: Element) {
    return !!el.closest(':disabled, [disabled], [aria-disabled="true"]');
  }
  function flush() {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const queue of [pending, pendingScroll]) {
      for (const [el, event] of queue) {
        if (enabled && nodes.get(el)?.events?.[event.name] === event.bindingId && !blocked(el))
          dispatch(event);
      }
      queue.clear();
    }
  }
  function emit(el: Element, name: RemoteEventType, key?: string, value?: RemoteValue) {
    const node = nodes.get(el);
    const bindingId = node?.events?.[name];
    if (!enabled || !node || bindingId === undefined || blocked(el)) return;
    if (value === undefined) {
      if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type))
        value = el.checked;
      else if (range(el)) value = el.valueAsNumber;
      else if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      )
        value = el.value;
    }
    const event = {
      name,
      nodeId: node.id,
      bindingId,
      ...(value !== undefined && { value }),
      ...(key !== undefined && { key }),
    };
    if (name === 'input' && range(el)) {
      if (gesture?.el === el) {
        if (gesture.values.size >= 64) gesture.values.delete(gesture.values.values().next().value);
        gesture.values.add(el.valueAsNumber);
      }
      pending.set(el, event);
      frame ||= requestAnimationFrame(flush);
    } else {
      flush();
      dispatch(event);
    }
  }
  function end(cancel: boolean) {
    if (!gesture) return;
    const { el, pointer, dirty, finish, values } = gesture;
    if (!cancel && values.size) {
      values.delete(el.valueAsNumber);
      released.set(el, { values, until: performance.now() + 500 });
      calibrate(el, nodes.get(el)?.props);
    }
    gesture = undefined;
    if (finish) cancelAnimationFrame(finish);
    if (el.hasPointerCapture?.(pointer)) el.releasePointerCapture(pointer);
    if (cancel) {
      pending.delete(el);
      const props = nodes.get(el)?.props;
      if (props?.value !== undefined) el.value = String(props.value);
      calibrate(el, props);
    } else if (dirty) {
      flush();
      emit(el, 'change');
    }
  }
  function platformValue(event: Event) {
    if (!enabled) return;
    let forwarded = false;
    for (const target of event.composedPath()) {
      if (target === event.currentTarget) break;
      if (!(target instanceof Element) || !isPlatformComponent(target) || composing.has(target))
        continue;
      const payload = (event as CustomEvent).detail;
      const current = nodes.get(target);
      if (!current || blocked(target)) continue;
      if (
        emitComponent(
          target,
          event.type as RemoteEventType,
          event.type === 'gt-scroll' && payload?.target instanceof HTMLElement
            ? { left: payload.target.scrollLeft, top: payload.target.scrollTop }
            : payload
        )
      )
        forwarded = true;
      if (event.type === 'gt-input' || event.type === 'gt-change') {
        const value = payload?.checked ?? payload?.value;
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
          emit(target, event.type === 'gt-input' ? 'input' : 'change', undefined, value);
        break;
      }
      if (forwarded) break;
    }
  }
  function emitComponent(target: Element, name: RemoteEventType, payload: unknown) {
    const node = nodes.get(target);
    const bindingId = node?.events?.[name];
    if (!enabled || !node || bindingId === undefined || blocked(target)) return false;
    const projected = remoteComponentDetail(node.tag, name, payload);
    if (!projected) return false;
    const event = { name, bindingId, nodeId: node.id, ...projected };
    if (name === 'gt-scroll') {
      pendingScroll.set(target, event);
      frame ||= requestAnimationFrame(flush);
    } else dispatch(event);
    return true;
  }
  function handle(event: Event) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (event.type === 'submit') event.preventDefault();
    if (event.type === 'click' || event.type === 'auxclick') {
      for (const element of event.composedPath()) {
        if (element === event.currentTarget) break;
        if (!(element instanceof Element) || element.localName !== 'gt-link') continue;
        const node = nodes.get(element);
        if (!node) continue;
        event.preventDefault();
        if (event.type === 'click' && enabled && event.isTrusted && !blocked(element))
          openLink(node);
        break;
      }
      if (event.type === 'auxclick') return;
    }
    const platform = isPlatformComponent(target);
    const platformText = platform && isRemoteTextComponent(target);
    const control =
      platform || target.closest('input,textarea,select,button,label,[tabindex],[role=button]');
    const pointer = (event as PointerEvent).pointerId;
    if (event.type === 'pointerdown' || event.type === 'dblclick') {
      if (
        control ||
        event
          .composedPath()
          .some((n) => n instanceof Element && nodes.get(n)?.events?.click !== undefined)
      )
        event.stopPropagation();
    }
    if (!enabled) return;
    if (blocked(target) && event.type !== 'focus' && event.type !== 'blur') {
      // A focusable aria-disabled control must not trap Tab or Escape.
      const key = (event as KeyboardEvent).key;
      if (event.cancelable && key !== 'Tab' && key !== 'Escape') event.preventDefault();
      return;
    }
    switch (event.type) {
      case 'pointerdown':
        if (range(target) && (event as PointerEvent).button === 0) {
          end(true);
          released.delete(target);
          gesture = { el: target, pointer, dirty: false, values: new Set() };
          try {
            target.setPointerCapture?.(pointer);
          } catch {
            /* Synthetic events have no active pointer. */
          }
        }
        return;
      case 'pointerup':
        // Chromium normally fires change after pointerup. Supply it only when absent.
        if (gesture && gesture.pointer === pointer)
          gesture.finish = requestAnimationFrame(() => end(false));
        return;
      case 'pointercancel':
      case 'lostpointercapture':
        if (gesture && gesture.pointer === pointer && !gesture.finish) end(true);
        return;
      case 'compositionstart':
        if (
          platformText ||
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement
        )
          composing.add(target);
        return;
      case 'compositionend':
        if (composing.delete(target)) {
          const value = platformText
            ? (target as HTMLGtInputElement | HTMLGtTextareaElement).value
            : undefined;
          emit(target, 'input', undefined, value);
        }
        return;
      case 'input':
      case 'change':
        if (platform || (event as InputEvent).isComposing || composing.has(target)) return;
        if (range(target)) {
          calibrate(target, nodes.get(target)?.props);
          if (gesture?.el === target) {
            if (event.type === 'input') gesture.dirty = true;
            else {
              gesture.dirty = false;
              end(false);
            }
          }
        }
        if (event.type === 'change') flush();
        break;
      case 'keydown':
        if ((event as KeyboardEvent).isComposing) return;
        if (!['Escape', 'Tab'].includes((event as KeyboardEvent).key) && control)
          event.stopPropagation();
        break;
      case 'dblclick':
        return;
    }
    const name = event.type as RemoteEventType;
    for (const el of event.composedPath()) {
      if (el === event.currentTarget) break;
      if (!(el instanceof Element)) continue;
      const node = nodes.get(el);
      const bindingId = node?.events?.[name];
      if (!node || bindingId === undefined) continue;
      if (name === 'contextmenu' && !blocked(el)) {
        event.preventDefault();
        event.stopPropagation();
        const { clientX, clientY } = event as MouseEvent;
        const anchor =
          clientX === 0 && clientY === 0 ? target.getBoundingClientRect() : undefined;
        flush();
        dispatch({
          name,
          nodeId: node.id,
          bindingId,
          detail: { clientX: anchor?.left ?? clientX, clientY: anchor?.bottom ?? clientY },
        });
      } else {
        emit(el, name, name === 'keydown' ? (event as KeyboardEvent).key : undefined);
      }
      break;
    }
  }
  const inputEvents = [
    'click',
    'contextmenu',
    'auxclick',
    'input',
    'change',
    'keydown',
    'focus',
    'blur',
    'submit',
    'compositionstart',
    'compositionend',
    'dblclick',
    'pointerdown',
    'pointerup',
    'pointercancel',
    'lostpointercapture',
  ];
  function listen(surface: ShadowRoot) {
    roots.add(surface);
    for (const type of inputEvents) {
      surface.addEventListener(type, handle, { capture: type === 'focus' || type === 'blur' });
    }
    for (const type of REMOTE_COMPONENT_EVENTS) surface.addEventListener(type, platformValue);
    return () => {
      roots.delete(surface);
      for (const type of inputEvents)
        surface.removeEventListener(type, handle, type === 'focus' || type === 'blur');
      for (const type of REMOTE_COMPONENT_EVENTS) surface.removeEventListener(type, platformValue);
    };
  }
  const unlisten = listen(root);
  window.addEventListener('blur', () => end(true), { signal: listeners.signal });

  return {
    listen,
    emitComponent,
    isComposing: (el: Element) => composing.has(el),
    update(el: Input, node: RemoteNode, prev?: RemoteNode) {
      const props = node.props;
      if (gesture?.el === el && blocked(el)) end(true);
      if (composing.has(el)) return;
      if (range(el)) {
        const recent = released.get(el);
        if (
          gesture?.el === el ||
          (recent &&
            recent.until > performance.now() &&
            recent.values.has(Number(props?.value)) &&
            prev?.props?.max === props?.max &&
            prev?.props?.progressRate === props?.progressRate &&
            !el.disabled)
        ) {
          paintRange(el, el.valueAsNumber, typeof props?.progressRate === 'number');
          return;
        }
        if (props?.value !== prev?.props?.value) released.delete(el);
      }
      // The last remote value can be unchanged even though local interpolation advanced.
      const restored = range(el) && suspended.delete(el);
      const changed = restored || !prev || props?.value !== prev.props?.value;
      if (changed && (props?.value !== undefined || prev?.props?.value !== undefined)) {
        const value = String(props?.value ?? '');
        if (el.value !== value) el.value = value;
      }
      if (range(el)) {
        if (
          changed ||
          ['progressRate', 'max', 'min', 'disabled'].some((k) => props?.[k] !== prev?.props?.[k])
        )
          calibrate(el, props);
      } else if (el instanceof HTMLInputElement) clocks.delete(el);
    },
    remove(el: Element) {
      if (gesture?.el === el) end(true);
      if (el instanceof HTMLInputElement) clocks.delete(el);
      composing.delete(el);
      pending.delete(el);
      pendingScroll.delete(el);
      schedule();
    },
    state(show: boolean, interactive: boolean) {
      visible = show;
      if (enabled && !interactive) {
        flush();
        end(true);
        composing.clear();
        let focused = [...roots].find((surface) => surface.activeElement)?.activeElement ?? null;
        while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
        if (focused instanceof HTMLElement) restore = focused;
      }
      if (!show) {
        for (const el of clocks.keys()) {
          suspended.add(el);
          released.delete(el);
        }
        clocks.clear();
      }
      enabled = interactive;
      (root.host as HTMLElement).inert = !enabled;
      if (enabled && restore) {
        if (restore.isConnected && document.activeElement === document.body)
          restore.focus({ preventScroll: true });
        restore = undefined;
      }
      schedule();
    },
    dispose() {
      unlisten();
      listeners.abort();
      end(true);
      cancelAnimationFrame(frame);
      clearInterval(timer);
      clocks.clear();
      pending.clear();
      pendingScroll.clear();
      composing.clear();
    },
  };
}
