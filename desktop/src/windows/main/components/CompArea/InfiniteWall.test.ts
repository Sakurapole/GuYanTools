import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { markRaw, nextTick, reactive } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CategoryItem, GridConfig, GridItem } from '../../types/grid';
import { homeCardLocator } from '../../composables/useHomeLocator';
import { resolveHomeLayout } from './homeLayouts';
import InfiniteWall from './InfiniteWall.vue';
import HomeWidgetArea from './HomeWidgetArea.vue';
import WidgetEditor from './WidgetEditor.vue';
import WidgetSizePicker from './WidgetSizePicker.vue';
import type { ContextMenuItem } from '../../composables/useContextMenu';

const menu = vi.hoisted(() => vi.fn<(x: number, y: number, items: ContextMenuItem[]) => void>());
vi.mock('../../stores/bar_store', () => ({ useBarStore: () => ({ openTab: vi.fn() }) }));
vi.mock('../../routes/router', () => ({
  router: { push: vi.fn() },
  registerPluginRoutes: vi.fn(),
}));
vi.mock('../../composables/useInAppNotification', () => ({ notifyError: vi.fn() }));
vi.mock('./WidgetEditor.vue', () => ({
  default: {
    name: 'WidgetEditor',
    props: ['visible', 'item', 'previewWidth', 'previewHeight'],
    template: '<div />',
  },
}));
vi.mock('./WidgetSizePicker.vue', () => ({
  default: { name: 'WidgetSizePicker', props: ['visible'], template: '<div />' },
}));

vi.mock('../../stores/app_config_store', () => ({
  useAppConfigStore: () => ({ config: { appearance: { theme: 'dark' } } }),
}));
vi.mock('../../composables/useContextMenu', () => ({
  useContextMenu: () => ({ open: menu, visible: { value: false } }),
}));
vi.mock('../../widgets/home/HomeWidgetRenderer.vue', () => ({
  default: {
    props: ['item', 'focusSize'],
    template: '<div class="contents"><span>{{ item.label }}</span><button>操作</button></div>',
  },
}));
vi.mock('../ui/UiScrollbar.vue', () => ({ default: { template: '<div><slot /></div>' } }));

enableAutoUnmount(afterEach);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  menu.mockClear();
  document.body.replaceChildren();
});

const config: GridConfig = {
  FIXED_UNIT_SIZE: 76,
  MIN_UNIT_SIZE: 1,
  GRID_GAP: 4,
  GRID_PADDING: 2,
  HOLD_DELAY_MS: 200,
  FIXED_COLUMNS: 16,
  MIN_VIEWPORT_WIDTH: 1024,
  MIN_VIEWPORT_HEIGHT: 640,
  STORAGE_KEY: 'home-test',
};

function widget(id: string, col: number): GridItem {
  return {
    id,
    label: id,
    widgetType: 'date',
    sourceType: 'builtin',
    col,
    row: 1,
    preferredCol: col,
    preferredRow: 1,
    colSpan: 2,
    rowSpan: 2,
    priority: col,
    color: '#194a72',
    isDragging: false,
    hidden: false,
  };
}

function pointer(target: EventTarget, type: string, x: number, y: number) {
  target.dispatchEvent(
    Object.assign(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }),
      { pointerId: 1 }
    )
  );
}

function setup() {
  const category = reactive<CategoryItem>({
    id: 'test',
    label: '测试',
    sortOrder: 1,
    icon: 'tools',
    gridItems: [widget('a', 1), widget('b', 3), { ...widget('hide', 5), hidden: true }],
  });
  const wall = mount(InfiniteWall, {
    attachTo: document.body,
    props: { category, config, widgetsActive: true },
  });
  const a = wall.get('[data-widget-id="a"]');
  const b = wall.get('[data-widget-id="b"]');
  vi.spyOn(a.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 16, 156, 156));
  vi.spyOn(wall.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1024, 768));
  return { wall, category, a, b };
}

describe('home layout selection and interaction', () => {
  it('defaults to the infinite canvas while retaining a distinct legacy grid', () => {
    expect(resolveHomeLayout()).toMatchObject({ navigation: 'ring', gap: 4 });
    expect(resolveHomeLayout().canvas).toBe(InfiniteWall);
    expect(resolveHomeLayout('grid').canvas).not.toBe(InfiniteWall);
    expect(resolveHomeLayout('grid').navigation).toBe('sidebar');
  });

  it('locates only the active category and never commits a temporary position or includes hidden widgets', async () => {
    const { wall, category, a } = setup();
    const first = category.gridItems[0];
    const before = { ...first };
    category.gridItems.push(widget('c', -104), widget('d', -102), widget('e', -100));
    for (let i = 0; i < 5; i++)
      category.gridItems.push({ ...widget('hidden' + i, 5 + 2 * i), hidden: true });
    await nextTick();
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: () => 'reduce',
    } as unknown as CSSStyleDeclaration);
    await a.trigger('click');
    expect(a.attributes('aria-expanded')).toBe('true');
    expect(homeCardLocator.value).toBeTypeOf('function');
    homeCardLocator.value?.();
    await nextTick();
    expect(a.attributes('aria-expanded')).toBe('false');
    const view = wall.get('.infinite-wall__world').element as HTMLElement;
    expect(view.style.transform).toBe('translate3d(8658px, 290px, 0)');
    expect(first).toEqual(before);
    expect(wall.emitted('layoutChange')).toBeUndefined();
    await wall.setProps({ widgetsActive: false });
    expect(homeCardLocator.value).toBeUndefined();
    await wall.setProps({ widgetsActive: true });
    expect(homeCardLocator.value).toBeTypeOf('function');
    category.gridItems = [];
    await nextTick();
    expect(homeCardLocator.value).toBeUndefined();
    category.gridItems = [first];
    await nextTick();
    wall.unmount();
    expect(homeCardLocator.value).toBeUndefined();
  });

  it('uses a temporary focus layout and keeps the same renderer mounted', async () => {
    const { wall, category, a, b } = setup();
    await nextTick();
    expect(wall.findAll('.grid-item')).toHaveLength(2);
    const before = b.attributes('style');
    const child = a.get('.contents').element;
    await a.get('span').trigger('click');
    expect(a.attributes('aria-expanded')).toBe('true');
    expect(a.attributes('style')).toContain('width: 396px');
    expect(b.attributes('style')).not.toBe(before);
    expect(a.get('.contents').element).toBe(child);
    expect(category.gridItems[0]).toMatchObject({ colSpan: 2, rowSpan: 2 });
    await wall.trigger('click');
    expect(b.attributes('style')).toBe(before);
    await a.trigger('keydown', { key: ' ' });
    expect(a.attributes('aria-expanded')).toBe('true');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(a.attributes('aria-expanded')).toBe('false');
    expect(wall.emitted('layoutChange')).toBeUndefined();
  });

  it('preserves clicks inside controls and emits the original widget for double-click actions', async () => {
    const { wall, category, a } = setup();
    await nextTick();
    const button = a.get('button');
    pointer(button.element, 'pointerdown', 40, 30);
    pointer(window, 'pointermove', 260, 250);
    pointer(window, 'pointerup', 260, 250);
    await button.trigger('click');
    await button.trigger('dblclick');
    expect(a.attributes('aria-expanded')).toBe('false');
    expect(wall.emitted('open')).toBeUndefined();
    expect(wall.emitted('layoutChange')).toBeUndefined();
    await a.trigger('dblclick');
    expect(wall.emitted('open')).toEqual([[category.gridItems[0]]]);
  });

  it('moves only the dragged widget, retains its settings and ignores the following synthetic click', async () => {
    const { wall, category, a } = setup();
    await nextTick();
    const original = { ...category.gridItems[0] };
    pointer(a.element, 'pointerdown', 44, 41);
    pointer(window, 'pointermove', 444, 361);
    await nextTick();
    expect(wall.find('.infinite-wall__drop').exists()).toBe(true);
    pointer(window, 'pointerup', 444, 361);
    a.element.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true })
    );
    await nextTick();
    expect(category.gridItems[0]).toEqual({
      ...original,
      col: 6,
      row: 5,
      preferredCol: 6,
      preferredRow: 5,
    });
    expect(wall.emitted('layoutChange')).toEqual([[[category.gridItems[0]]]]);
    expect(category.gridItems[1]).toEqual(widget('b', 3));
    expect(a.attributes('aria-expanded')).toBe('false');
  });

  it('persists signed coordinates after panning and never creates a second copy of the same card', async () => {
    const { wall, category, a } = setup();
    await nextTick();
    await wall.trigger('wheel', { deltaX: -320, deltaY: -240 });
    window.dispatchEvent(new Event('blur'));
    await nextTick();
    expect(wall.get('.infinite-wall__world').attributes('style')).toContain('320px, 240px');
    expect(wall.findAll('[data-widget-id="a"]')).toHaveLength(1);
    vi.mocked(a.element.getBoundingClientRect).mockReturnValue(new DOMRect(336, 256, 156, 156));
    pointer(a.element, 'pointerdown', 366, 286);
    pointer(window, 'pointermove', 126, 206);
    pointer(window, 'pointerup', 126, 206);
    await nextTick();
    expect(category.gridItems[0]).toMatchObject({
      col: -2,
      row: 0,
      preferredCol: -2,
      preferredRow: 0,
    });
    expect(wall.findAll('[data-widget-id="a"]')).toHaveLength(1);
  });

  it('can drag far past a full wall without constraining the drop to its final row', async () => {
    // 4 columns by 2 rows, exactly filled by the two cards in the fixture.
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(348);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(188);
    const { wall, category, a } = setup();
    await nextTick();
    pointer(a.element, 'pointerdown', 44, 41);
    pointer(window, 'pointermove', 44, 1200);
    pointer(window, 'pointerup', 44, 1200);
    await nextTick();
    expect(category.gridItems[0]).toMatchObject({ row: 16, preferredRow: 16 });
    expect(category.gridItems[1]).toEqual(widget('b', 3));
    expect(wall.emitted('layoutChange')).toHaveLength(1);
  });

  it('cancels a pending move and clears the selection when a slot changes category', async () => {
    const { wall, category, a } = setup();
    await nextTick();
    await a.trigger('click');
    expect(a.attributes('aria-expanded')).toBe('true');
    pointer(a.element, 'pointerdown', 24, 12);
    await wall.setProps({ category: { ...category, id: 'next', gridItems: [widget('a', 2)] } });
    pointer(window, 'pointermove', 478, 112);
    pointer(window, 'pointerup', 478, 112);
    await nextTick();
    expect(wall.get('[data-widget-id="a"]').attributes('aria-expanded')).toBe('false');
    expect(category.gridItems[0]).toEqual(widget('a', 1));
    expect(wall.emitted('layoutChange')).toBeUndefined();
  });

  it.each(['pointercancel', 'Escape', 'blur', 'deactivate'])(
    'cancels a drag on %s without persisting or selecting',
    async (reason) => {
      const { wall, category, a } = setup();
      await nextTick();
      pointer(a.element, 'pointerdown', 32, 32);
      pointer(window, 'pointermove', 270, 190);
      if (reason === 'pointercancel') pointer(window, 'pointercancel', 270, 190);
      if (reason === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: reason }));
      if (reason === 'blur') window.dispatchEvent(new Event('blur'));
      if (reason === 'deactivate') await wall.setProps({ widgetsActive: false });
      pointer(window, 'pointerup', 270, 190);
      a.element.dispatchEvent(
        new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true })
      );
      await nextTick();
      expect(wall.find('.infinite-wall__drop').exists()).toBe(false);
      expect(category.gridItems[0]).toEqual(widget('a', 1));
      expect(a.attributes('aria-expanded')).toBe('false');
      expect(wall.emitted('layoutChange')).toBeUndefined();
    }
  );
});

describe('shared home widget area', () => {
  function mountArea() {
    const category = reactive<CategoryItem>({
      id: 'work',
      label: '工作',
      sortOrder: 0,
      icon: 'tool',
      gridItems: [
        {
          ...widget('calendar', 1),
          backgroundImage: 'app://home/sample.png',
          backgroundStyle: { opacity: 0.7, textColor: '#efefef' },
          responsiveSizes: {
            narrow: { colSpan: 2, rowSpan: 2 },
            standard: { colSpan: 4, rowSpan: 2 },
            wide: { colSpan: 4, rowSpan: 3 },
          },
        },
        widget('second', 6),
      ],
    });
    const area = mount(HomeWidgetArea, {
      attachTo: document.body,
      props: { category, config, layout: markRaw(resolveHomeLayout()), widgetsActive: true },
    });
    return { area, category, calendar: area.get('[data-widget-id="calendar"]') };
  }

  function choose(id: string) {
    const item = menu.mock.lastCall?.[2].find((entry) => entry.id === id);
    expect(item?.action).toBeTypeOf('function');
    item?.action?.();
  }

  it('renders the breakpoint size and edits the saved card even when the user opens its menu from the enlarged view', async () => {
    const size = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1024);
    const { area, category, calendar } = mountArea();
    await nextTick();
    const item = category.gridItems[0];
    const sizes = JSON.stringify(item.responsiveSizes);
    expect(calendar.attributes('style')).toContain('width: 156px');
    for (const [width, x, y] of [
      [1025, 316, 156],
      [1599, 316, 156],
      [1600, 316, 236],
      [1024, 156, 156],
    ]) {
      size.mockReturnValue(width);
      window.dispatchEvent(new Event('resize'));
      await nextTick();
      expect(calendar.attributes('style')).toContain('width: ' + x + 'px');
      expect(calendar.attributes('style')).toContain('height: ' + y + 'px');
    }
    await calendar.trigger('click');
    expect(calendar.attributes('style')).toContain('width: 396px');
    expect(calendar.get('img').attributes('src')).toBe(item.backgroundImage);
    await calendar.trigger('contextmenu');
    choose('edit-calendar');
    await flushPromises();
    expect(area.findAllComponents(WidgetEditor)).toHaveLength(1);
    const editor = area.getComponent(WidgetEditor);
    expect(editor.props()).toMatchObject({ visible: true, previewWidth: 156, previewHeight: 156 });
    expect(editor.props('item')).toBe(item);
    expect(area.emitted('layoutChange')).toBeUndefined();
    editor.vm.$emit('confirm', { ...item, label: '更新后的日历' });
    await nextTick();
    expect(area.emitted('layoutChange')).toEqual([['work', [item]]]);
    expect(item.label).toBe('更新后的日历');
    expect(JSON.stringify(item.responsiveSizes)).toBe(sizes);
    expect(item.backgroundStyle).toEqual({ opacity: 0.7, textColor: '#efefef' });
  });

  it('renders the wallpaper menu as an icon and label with the original action', async () => {
    vi.stubGlobal('homeWallpaperApi', {});
    const { area } = mountArea();
    await area.get('.infinite-wall').trigger('contextmenu', { clientX: 300, clientY: 360 });
    const wallpaper = menu.mock.lastCall?.[2].find((entry) => entry.id === 'area-wallpaper');
    expect(wallpaper?.label).toBe('Wallpaper Engine 壁纸');
    expect(wallpaper?.icon).toBeTruthy();
    choose('area-wallpaper');
    expect(area.emitted('chooseWallpaper')).toHaveLength(1);
    expect(area.emitted('changeBackground')).toBeUndefined();
  });

  it('creates at the requested gap and defers plugin mounting until instance settings have been saved', async () => {
    const { area, category } = mountArea();
    await nextTick();
    await area.get('.infinite-wall').trigger('contextmenu', { clientX: 178, clientY: 340 });
    choose('area-create');
    await nextTick();
    const picker = area.getComponent(WidgetSizePicker);
    expect(picker.props('visible')).toBe(true);
    picker.vm.$emit('confirm', {
      label: '插件',
      widgetType: 'plugin',
      sourceType: 'plugin',
      widgetConfig: {
        pluginId: 'demo',
        widgetId: 'card',
        layout: 'fixed',
        openMode: 'window',
      },
      pluginSettings: { compact: true },
      colSpan: 3,
      rowSpan: 2,
      color: '#101821',
    });
    const [categoryId, item, insert, settings] =
      area.emitted<[string, GridItem, () => void, Record<string, unknown>]>('itemCreated')![0];
    expect(categoryId).toBe('work');
    expect(item).toMatchObject({ col: 3, row: 5, preferredCol: 3, preferredRow: 5 });
    expect(settings).toEqual({ compact: true });
    expect(category.gridItems).toHaveLength(2);
    insert();
    insert();
    await nextTick();
    expect(category.gridItems).toHaveLength(3);
    expect(category.gridItems[2].widgetConfig).toMatchObject({ openMode: 'window' });
    expect(area.emitted('layoutChange')).toBeUndefined();
  });
});
