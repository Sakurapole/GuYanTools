import type { RemoteEvent, RemoteEventType, RemoteNode, RemoteValue } from '@guyantools/plugin-sdk';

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
  dispatch: Dispatch
) {
  const listeners = new AbortController();
  const clocks = new Map<HTMLInputElement, { value: number; rate: number; start: number }>();
  const suspended = new WeakSet<HTMLInputElement>();
  const composing = new Set<Input>();
  const pending = new Map<Element, Parameters<Dispatch>[0]>();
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
    return !!el.closest(':disabled, [aria-disabled="true"]');
  }
  function flush() {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const [el, event] of pending) {
      if (enabled && nodes.get(el)?.events?.input === event.bindingId && !blocked(el))
        dispatch(event);
    }
    pending.clear();
  }
  function emit(el: Element, name: RemoteEventType, key?: string) {
    const node = nodes.get(el);
    const bindingId = node?.events?.[name];
    if (!enabled || !node || bindingId === undefined || el.matches(':disabled')) return;
    let value: RemoteValue | undefined;
    if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type))
      value = el.checked;
    else if (range(el)) value = el.valueAsNumber;
    else if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    )
      value = el.value;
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
  function handle(event: Event) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (event.type === 'submit') event.preventDefault();
    const control = target.closest('input,textarea,select,button,label,[tabindex],[role=button]');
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
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
          composing.add(target);
        return;
      case 'compositionend':
        if (
          (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
          composing.delete(target)
        )
          emit(target, 'input');
        return;
      case 'input':
      case 'change':
        if ((event as InputEvent).isComposing || composing.has(target as Input)) return;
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
        if ((event as KeyboardEvent).key !== 'Escape' && control) event.stopPropagation();
        break;
      case 'dblclick':
        return;
    }
    const name = event.type as RemoteEventType;
    for (const el of event.composedPath()) {
      if (el === root) break;
      if (el instanceof Element && nodes.get(el)?.events?.[name] !== undefined) {
        emit(el, name, name === 'keydown' ? (event as KeyboardEvent).key : undefined);
        break;
      }
    }
  }
  for (const type of [
    'click',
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
  ]) {
    root.addEventListener(type, handle, {
      capture: type === 'focus' || type === 'blur',
      signal: listeners.signal,
    });
  }
  window.addEventListener('blur', () => end(true), { signal: listeners.signal });

  return {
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
      composing.delete(el as Input);
      pending.delete(el);
      schedule();
    },
    state(show: boolean, interactive: boolean) {
      visible = show;
      if (enabled && !interactive) {
        flush();
        end(true);
        composing.clear();
        if (root.activeElement instanceof HTMLElement) restore = root.activeElement;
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
      listeners.abort();
      end(true);
      cancelAnimationFrame(frame);
      clearInterval(timer);
      clocks.clear();
      pending.clear();
      composing.clear();
    },
  };
}
