import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CategoryItem } from '../../types/grid';
import CategoryRing from './CategoryRing.vue';

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-app-motion');
  localStorage.removeItem('home-category-anchor:default');
  localStorage.removeItem('home-category-anchor:another');
  document.body.replaceChildren();
});

function setup(count = 12, activeIndex = 9) {
  const categories = Array.from({ length: count }, (_, i): CategoryItem => ({
    id: String(i),
    label: '分类' + i,
    icon: '',
    sortOrder: i,
    gridItems: [],
  }));
  const wrapper = mount(CategoryRing, {
    attachTo: document.body,
    props: {
      open: false,
      categories,
      activeIndex,
      background: {},
      videoStyle: {},
      'onUpdate:open': (open: boolean) => {
        void wrapper.setProps({ open });
      },
    },
    global: { stubs: { HomeIcon: true } },
  });
  const trigger = wrapper.get('.category-trigger');
  const ring = () => document.querySelector<HTMLElement>('.category-ring')!;
  const key = async (name: string) => {
    ring().dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
    );
    await nextTick();
  };
  return { wrapper, trigger, ring, key };
}

function mockMotion(node: HTMLElement, currentTime = 420) {
  class Motion {
    reverse = vi.fn();
    playback = Promise.withResolvers<void>();
    finished = this.playback.promise;
    currentTime = currentTime;
    constructor(readonly animationName: string) {}
  }
  vi.stubGlobal('CSSAnimation', Motion);
  const orbit = new Motion('ring-unfold-scoped');
  const position = new Motion('ring-position-scoped');
  const unrelated = new Motion('icon-spin');
  const getAnimations = vi.fn(() => [orbit, position, unrelated]);
  Object.defineProperty(node, 'getAnimations', { value: getAnimations });
  return { orbit, position, unrelated, getAnimations };
}

function pointer(target: EventTarget, type: string, x: number, y: number, id = 4) {
  target.dispatchEvent(
    Object.assign(
      new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true }),
      { pointerId: id }
    )
  );
}
function dragSetup() {
  const result = setup(4, 0);
  const anchor = result.wrapper.get('.category-anchor').element as HTMLElement;
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 636, 48, 48));
  vi.spyOn(anchor.parentElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 40, 1000, 660)
  );
  return { ...result, anchor };
}

describe('home category ring', () => {
  it('retains the grip point, clamps the whole button to Home and keeps positions separate per profile', async () => {
    const { trigger, wrapper, anchor, ring } = dragSetup();
    pointer(trigger.element, 'pointerdown', 28, 644);
    pointer(window, 'pointermove', 488, 370);
    pointer(window, 'pointerup', 488, 370);
    trigger.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await nextTick();
    expect(ring()).toBeNull();
    expect(anchor.style.left).toBe('50%');
    expect(parseFloat(anchor.style.top)).toBeCloseTo((322 / 612) * 100);
    await wrapper.setProps({ profileKey: 'another' });
    expect(anchor.style.left).toBe('');
    pointer(trigger.element, 'pointerdown', 40, 660);
    pointer(window, 'pointermove', 1500, -50);
    pointer(window, 'pointerup', 1500, -50);
    await nextTick();
    expect(anchor.style.left).toBe('100%');
    expect(anchor.style.top).toBe('0%');
    await wrapper.setProps({ profileKey: 'default' });
    expect(anchor.style.left).toBe('50%');
    // Starting a new click clears the previous drag guard.
    pointer(trigger.element, 'pointerdown', 41, 661);
    pointer(window, 'pointerup', 43, 663);
    trigger.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await nextTick();
    expect(ring()).not.toBeNull();
  });

  it.each(['pointercancel', 'blur', 'Escape'])(
    'restores the anchor after %s and discards the synthetic click',
    async (reason) => {
      const { trigger, anchor, ring } = dragSetup();
      pointer(trigger.element, 'pointerdown', 40, 660);
      pointer(window, 'pointermove', 420, 550, 5);
      await nextTick();
      expect(anchor.style.left).toBe('');
      pointer(window, 'pointermove', 420, 550);
      await nextTick();
      expect(anchor.style.left).not.toBe('');
      if (reason === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: reason }));
      else if (reason === 'blur') window.dispatchEvent(new Event('blur'));
      else pointer(window, reason, 420, 550);
      pointer(window, 'pointerup', 420, 550);
      trigger.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      await nextTick();
      expect(anchor.style.left).toBe('');
      expect(ring()).toBeNull();
      expect(localStorage.getItem('home-category-anchor:default')).toBeNull();
    }
  );
  it('opens on the active category page, supports keyboard paging and preserves absolute category indexes', async () => {
    const { wrapper, trigger, ring, key } = setup();
    await trigger.trigger('click');
    await nextTick();
    expect(ring().querySelector('[aria-current=page]')?.textContent).toBe('分类9');
    expect(document.activeElement?.textContent).toBe('分类9');
    await key('PageUp');
    await key('ArrowRight');
    expect(document.activeElement?.textContent).toBe('分类1');
    (document.activeElement as HTMLElement).click();
    expect(wrapper.emitted('select')).toEqual([[1]]);
    await nextTick();
    expect(ring()).toBeNull();
    expect(document.activeElement).toBe(trigger.element);
  });

  it('uses the trigger as the center of a single rotating ring and keeps it inside the window', async () => {
    const { wrapper, trigger, ring } = setup(4, 0);
    const anchor = wrapper.get('.category-anchor').element;
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 660, 48, 48));
    await trigger.trigger('click');
    await nextTick();
    const center = ring().querySelector('.category-trigger');
    expect(center).toBe(trigger.element);
    expect(ring().querySelectorAll('.category-ring__orbit')).toHaveLength(1);
    const x = Number.parseFloat(ring().style.left) + 158;
    const y = Number.parseFloat(ring().style.top) + 158;
    expect(x + Number.parseFloat(ring().style.getPropertyValue('--ring-dx'))).toBe(40);
    expect(y + Number.parseFloat(ring().style.getPropertyValue('--ring-dy'))).toBe(684);
    const buttons = ring().querySelectorAll<HTMLElement>('.category-ring__entry');
    expect(buttons).toHaveLength(5);
    for (const button of buttons) {
      expect(
        Math.hypot(parseFloat(button.style.left) - 50, parseFloat(button.style.top) - 50)
      ).toBeCloseTo(35.5);
    }
    await trigger.trigger('click');
    expect(ring()).toBeNull();
  });

  it('reverses the current motion once and keeps the ring mounted until the last animation settles', async () => {
    const { trigger, ring, key } = setup();
    await trigger.trigger('click');
    const panel = ring();
    const { orbit, position, unrelated, getAnimations } = mockMotion(panel, 130);
    await key('Escape');
    pointer(panel.parentElement!, 'pointerdown', 300, 300);
    expect(getAnimations).toHaveBeenCalledWith({ subtree: true });
    expect(orbit.reverse).toHaveBeenCalledOnce();
    expect(position.reverse).toHaveBeenCalledOnce();
    expect(unrelated.reverse).not.toHaveBeenCalled();
    expect(orbit.currentTime).toBe(130);
    position.playback.resolve();
    await flushPromises();
    expect(ring()).toBe(panel);
    expect(panel.hasAttribute('inert')).toBe(true);
    orbit.playback.reject(new DOMException('Animation cancelled', 'AbortError'));
    await flushPromises();
    expect(ring()).toBeNull();
    expect(document.activeElement).toBe(trigger.element);
  });

  it('opens the add form immediately and does not steal its focus when the ring finishes closing', async () => {
    const { wrapper, trigger, ring } = setup();
    await trigger.trigger('click');
    const { orbit, position } = mockMotion(ring());
    ring().querySelector<HTMLElement>('.category-ring__add')!.click();
    expect(wrapper.emitted('add')).toHaveLength(1);
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    orbit.playback.resolve();
    position.playback.resolve();
    await flushPromises();
    expect(ring()).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it('ignores a previous exit after the parent resets and reopens the ring', async () => {
    const { wrapper, trigger, ring } = setup();
    await trigger.trigger('click');
    const { orbit, position } = mockMotion(ring());
    await trigger.trigger('click');
    await wrapper.setProps({ open: false });
    await trigger.trigger('click');
    orbit.playback.resolve();
    position.playback.resolve();
    await flushPromises();
    expect(ring()).not.toBeNull();
    expect(ring().hasAttribute('inert')).toBe(false);
  });

  it.each([0, 420])(
    'closes immediately at time zero or with reduced motion (time %i)',
    async (time) => {
      if (time) document.documentElement.setAttribute('data-app-motion', 'reduce');
      const { trigger, ring } = setup();
      await trigger.trigger('click');
      const { orbit } = mockMotion(ring(), time);
      await trigger.trigger('click');
      expect(orbit.reverse).not.toHaveBeenCalled();
      expect(ring()).toBeNull();
    }
  );

  it('keeps add and personalization reachable with no categories and closes on Escape and outside press', async () => {
    const { wrapper, trigger, ring, key } = setup(0, 0);
    await trigger.trigger('contextmenu');
    expect(wrapper.emitted('settings')).toHaveLength(1);
    await trigger.trigger('click');
    await key('Escape');
    expect(ring()).toBeNull();
    await trigger.trigger('click');
    document
      .querySelector('.category-ring-mask')!
      .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await nextTick();
    expect(ring()).toBeNull();
    await trigger.trigger('click');
    ring().querySelector<HTMLElement>('.category-ring__add')!.click();
    await nextTick();
    expect(wrapper.emitted('add')).toHaveLength(1);
    expect(ring()).toBeNull();
  });
});
