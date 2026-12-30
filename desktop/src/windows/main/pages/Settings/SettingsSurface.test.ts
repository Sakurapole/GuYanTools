import { enableAutoUnmount, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS_CARD_ORDER } from '@/contracts/app_config';
import { useContextMenu } from '../../composables/useContextMenu';
import SettingsCardSizeDialog from './SettingsCardSizeDialog.vue';
import SettingsSurface from './SettingsSurface.vue';
import { SETTINGS_CARD_INSET, settingsCardRects } from './settingsCardLayout';

enableAutoUnmount(afterEach);
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const order = [...DEFAULT_SETTINGS_CARD_ORDER];
const setup = () =>
  mount(SettingsSurface, {
    attachTo: document.body,
    global: { plugins: [createPinia()] },
    props: { order, cards: true },
    slots: { default: '<div class="test-form">设置项</div>' },
  });

function pointer(target: EventTarget, type: string, x: number, y: number, shiftKey = false) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    shiftKey,
  });
  target.dispatchEvent(Object.assign(event, { pointerId: 1 }));
}

describe('settings card surface', () => {
  it('persists a free drop using the world offset and grip, without adding preview copies', async () => {
    const wrapper = setup();
    await nextTick();
    const from = wrapper.get('[data-tab="general"] button');
    vi.spyOn(wrapper.element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(20, 90, 1060, 700)
    );
    await wrapper.trigger('wheel', { deltaX: -1440, deltaY: 2300 });
    window.dispatchEvent(new Event('blur'));
    expect(wrapper.get('.settings-world').attributes('style')).toContain(
      'translate3d(1440px, -2300px, 0)'
    );
    const rect = new DOMRect(100, 200, 260, 150);
    vi.spyOn(from.element, 'getBoundingClientRect').mockReturnValue(rect);
    pointer(from.element, 'pointerdown', 122, 246);
    pointer(wrapper.element, 'pointermove', 321, 388);
    await nextTick();
    expect(wrapper.findAll('.settings-tile')).toHaveLength(order.length);
    expect(wrapper.find('.settings-tile--target').exists()).toBe(false);
    expect(wrapper.emitted('placements')).toBeUndefined();
    pointer(wrapper.element, 'pointerup', 322, 396);
    expect(wrapper.emitted('placements')).toEqual([
      [{ general: { position: { x: -1160, y: 2560 } } }],
    ]);
    expect(wrapper.emitted('reorder')).toBeUndefined();
  });

  it('can explicitly drop over an occupied card without sorting, and cancels edge motion', async () => {
    const wrapper = setup();
    await nextTick();
    const from = wrapper.get('[data-tab="general"] button');
    const [, second] = settingsCardRects(window.innerWidth, window.innerHeight, order.length);
    vi.spyOn(wrapper.element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1024, 768)
    );
    pointer(from.element, 'pointerdown', 20, 20);
    pointer(wrapper.element, 'pointermove', 6, 6);
    expect(wrapper.get('.settings-world').attributes('style')).toContain(
      'translate3d(10px, 10px, 0)'
    );
    pointer(wrapper.element, 'pointercancel', 6, 6);
    expect(wrapper.emitted('placements')).toBeUndefined();
    pointer(from.element, 'pointerdown', 20, 20);
    pointer(wrapper.element, 'pointermove', second.x + 40, 70, true);
    pointer(wrapper.element, 'pointerup', second.x + 40, 70, true);
    expect(wrapper.emitted('placements')).toHaveLength(1);
    expect(wrapper.emitted('reorder')).toBeUndefined();
  });

  it('opens a card-specific size editor without opening the settings form', async () => {
    const wrapper = setup();
    const menu = useContextMenu();
    const position = { x: -2000, y: 140 };
    await wrapper.setProps({ placements: { terminal: { position } } });
    await wrapper
      .get('[data-tab="terminal"] button')
      .trigger('contextmenu', { clientX: 112, clientY: 129 });
    expect(menu.visible.value).toBe(true);
    expect(menu.position).toMatchObject({ x: 112, y: 129 });
    expect(menu.items.value.find((item) => item.id === 'settings-card-auto-size')?.disabled).toBe(
      true
    );
    menu.items.value[0].action?.();
    menu.close();
    await nextTick();
    const dialog = wrapper.getComponent(SettingsCardSizeDialog);
    expect(dialog.props('title')).toBe('终端');
    dialog.vm.$emit('apply', { width: 278, height: 470 });
    await nextTick();
    expect(wrapper.emitted('placements')).toEqual([
      [{ terminal: { position, size: { width: 278, height: 470 } } }],
    ]);
    expect(wrapper.emitted('open')).toBeUndefined();
    expect(wrapper.findComponent(SettingsCardSizeDialog).exists()).toBe(false);
  });

  it('reveals the focused card exactly once and retains its position after the config refresh', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(438);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(666);
    const wrapper = setup();
    await nextTick();
    const target = wrapper.get('[data-tab="quick-launch"] button').element as HTMLElement;
    const world = wrapper.get('.settings-world');
    target.focus();
    const last = settingsCardRects(438, 666, order.length).at(-1)!;
    const expected = `translate3d(0px, ${666 - SETTINGS_CARD_INSET - last.height - last.y}px, 0)`;
    expect(world.attributes('style')).toContain(expected);
    await wrapper.setProps({ order: [...order] });
    expect(world.attributes('style')).toContain(expected);
    (wrapper.get('[data-tab="general"] button').element as HTMLElement).focus();
    expect(world.attributes('style')).toContain('translate3d(0px, 0px, 0)');
  });

  it('mounts one form only in the expanded tile and shares it with the tabs/search surface', async () => {
    const wrapper = setup();
    await nextTick();
    const tile = wrapper.get('[data-tab="terminal"]');
    const original = tile.element;
    expect(wrapper.findAll('.settings-tile')).toHaveLength(order.length);
    expect(wrapper.find('.test-form').exists()).toBe(false);
    await tile.get('button').trigger('click');
    expect(wrapper.emitted('open')).toEqual([['terminal']]);
    await wrapper.setProps({ expanded: 'terminal' });
    expect(tile.element).toBe(original);
    expect(wrapper.findAll('.test-form')).toHaveLength(1);
    expect(tile.find('.test-form').exists()).toBe(true);
    expect(wrapper.findAll('.settings-tile[inert]')).toHaveLength(order.length - 1);
    const world = wrapper.get('.settings-world');
    const before = world.attributes('style');
    await tile.trigger('wheel', { deltaY: 120 });
    expect(world.attributes('style')).toBe(before);
    await tile.trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('close')).toHaveLength(1);
    await wrapper.setProps({ expanded: undefined });
    await nextTick();
    expect(document.activeElement).toBe(tile.get('button').element);
    await wrapper.setProps({ cards: false });
    expect(wrapper.findAll('.test-form')).toHaveLength(1);
    expect(wrapper.find('.settings-tile').exists()).toBe(false);
  });

  it('closes a compact panel on a backdrop click but keeps it open for controls and overlays', async () => {
    const wrapper = setup();
    await wrapper.setProps({ expanded: 'general' });
    const world = wrapper.get('.settings-world');
    expect(wrapper.get('.settings-tile--open').attributes('style')).toContain('height: auto');
    await wrapper.get('.test-form').trigger('click');
    const overlay = document.createElement('div');
    overlay.dataset.gtOverlay = 'select';
    document.body.append(overlay);
    await world.trigger('click');
    expect(wrapper.emitted('close')).toBeUndefined();
    overlay.remove();
    await world.trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('uses original slot geometry after panning and consumes the click after a completed drag', async () => {
    const wrapper = setup();
    await nextTick();
    await wrapper.trigger('wheel', { deltaX: -16, deltaY: 35 });
    window.dispatchEvent(new Event('blur'));
    const world = wrapper.get('.settings-world');
    expect(world.attributes('style')).toContain('translate3d(16px, -35px, 0)');
    const [first, second] = settingsCardRects(window.innerWidth, window.innerHeight, order.length);
    const from = wrapper.get('[data-tab="general"] button');
    pointer(from.element, 'pointerdown', first.x + 30, first.y + 30);
    pointer(wrapper.element, 'pointermove', second.x + 26, second.y + 50);
    await nextTick();
    expect(wrapper.findAll('.settings-tile')).toHaveLength(order.length);
    expect(wrapper.get('.settings-tile--target').attributes('data-tab')).toBe('file-transfer');
    pointer(wrapper.element, 'pointerup', second.x + 26, second.y + 50);
    from.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(wrapper.emitted('open')).toBeUndefined();
    expect(wrapper.emitted('reorder')).toEqual([[['file-transfer', 'general', ...order.slice(2)]]]);
  });

  it('cancels a drag without saving and allows later clicks and keyboard reordering', async () => {
    const wrapper = setup();
    await nextTick();
    const from = wrapper.get('[data-tab="general"] button');
    pointer(from.element, 'pointerdown', 50, 50);
    pointer(wrapper.element, 'pointermove', 480, 80);
    await from.trigger('keydown', { key: 'Escape' });
    pointer(wrapper.element, 'pointerup', 480, 80);
    expect(wrapper.find('.settings-tile--moving').exists()).toBe(false);
    expect(wrapper.emitted('reorder')).toBeUndefined();
    pointer(from.element, 'pointerdown', 50, 50);
    pointer(wrapper.element, 'pointermove', 52, 51);
    pointer(wrapper.element, 'pointerup', 52, 51);
    from.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(wrapper.emitted('open')).toEqual([['general']]);
    await from.trigger('keydown', { key: 'ArrowDown', altKey: true });
    expect(wrapper.emitted('reorder')).toEqual([[['file-transfer', 'general', ...order.slice(2)]]]);
  });
});
