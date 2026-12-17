import type { Meta, StoryObj } from '@storybook/web-components-vite';
import { renderElement, storyContainer } from './helpers';

const meta = { title: 'Overlays and Menus' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const Tooltip: Story = { render: () => renderElement('gt-tooltip', { content: 'Helpful context', open: true }, '<gt-button size="sm">Hover target</gt-button>') };
export const Dialog: Story = { render: () => storyContainer(renderElement('gt-dialog', { open: true, 'aria-label': 'Settings dialog' }, '<strong slot="header">Settings</strong><p>Dialog content</p><gt-button slot="footer">Close</gt-button>')) };
export const Drawer: Story = { render: () => storyContainer(renderElement('gt-drawer', { open: true, position: 'right', 'aria-label': 'Details drawer' }, '<strong slot="header">Details</strong><p>Drawer content</p><gt-button slot="footer">Done</gt-button>'), 'min(100%, 640px)') };
export const Menu: Story = { render: () => renderElement('gt-menu', { visible: true, x: 12, y: 12 }, '<gt-menu-item>Open</gt-menu-item><gt-menu-divider></gt-menu-divider><gt-menu-item disabled>Delete</gt-menu-item>') };
export const MultilevelMenu: Story = {
  name: '多级菜单',
  parameters: { layout: 'padded' },
  render: () => {
    const example = document.createElement('div');
    const trigger = renderElement('gt-button', { 'data-menu-trigger': true }, '人物和食物');
    const menu = renderElement(
      'gt-menu',
      { 'aria-label': '人物和食物', outsideIgnoreSelector: '[data-menu-trigger]' },
      `<gt-menu-item>杰·盖茨比</gt-menu-item>
      <gt-menu-item>
        <svg slot="icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <rect x="1" y="3" width="14" height="9" rx="1.5" />
          <circle cx="8" cy="7.5" r="2.5" />
          <path d="M3 14h10M3 7v1m10-1v1" />
        </svg>
        黛西·布坎南
      </gt-menu-item>
      <gt-menu-divider></gt-menu-divider>
      <gt-menu-item>尼克·卡拉威</gt-menu-item>
      <gt-menu-item>其他
        <gt-menu slot="submenu">
          <gt-menu-item>乔丹·贝克</gt-menu-item>
          <gt-menu-item>汤姆·布坎南</gt-menu-item>
          <gt-menu-item>食物
            <gt-menu slot="submenu">
              <gt-menu-item>苹果派</gt-menu-item>
              <gt-menu-item>三明治</gt-menu-item>
            </gt-menu>
          </gt-menu-item>
          <gt-menu-item disabled>其他
            <gt-menu slot="submenu"><gt-menu-item>暂无其他选项</gt-menu-item></gt-menu>
          </gt-menu-item>
        </gt-menu>
      </gt-menu-item>`
    );
    trigger.addEventListener('gt-click', () => {
      const rect = trigger.getBoundingClientRect();
      menu.x = rect.left;
      menu.y = rect.bottom + 4;
      menu.visible = !menu.visible;
    });
    example.append(trigger, menu);
    return example;
  },
};
export const MenuItem: Story = { render: () => renderElement('gt-menu-item', {}, 'Menu action') };
export const MenuDivider: Story = { render: () => renderElement('gt-menu-divider') };
export const Disclosure: Story = { render: () => renderElement('gt-disclosure', { open: true, title: 'Advanced options' }, 'Expanded content') };
export const PopupSurface: Story = { render: () => renderElement('gt-popup-surface', { open: true, variant: 'floating' }, 'Floating content') };
