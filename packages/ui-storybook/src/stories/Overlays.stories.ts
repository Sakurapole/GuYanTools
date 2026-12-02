import type { Meta, StoryObj } from '@storybook/web-components-vite';
import { renderElement, storyContainer } from './helpers';

const meta = { title: 'Overlays and Menus' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const Tooltip: Story = { render: () => renderElement('gt-tooltip', { content: 'Helpful context', open: true }, '<gt-button size="sm">Hover target</gt-button>') };
export const Dialog: Story = { render: () => storyContainer(renderElement('gt-dialog', { open: true, 'aria-label': 'Settings dialog' }, '<strong slot="header">Settings</strong><p>Dialog content</p><gt-button slot="footer">Close</gt-button>')) };
export const Drawer: Story = { render: () => storyContainer(renderElement('gt-drawer', { open: true, position: 'right', 'aria-label': 'Details drawer' }, '<strong slot="header">Details</strong><p>Drawer content</p><gt-button slot="footer">Done</gt-button>'), 'min(100%, 640px)') };
export const Menu: Story = { render: () => renderElement('gt-menu', { visible: true, x: 12, y: 12 }, '<gt-menu-item>Open</gt-menu-item><gt-menu-divider></gt-menu-divider><gt-menu-item disabled>Delete</gt-menu-item>') };
export const MenuItem: Story = { render: () => renderElement('gt-menu-item', {}, 'Menu action') };
export const MenuDivider: Story = { render: () => renderElement('gt-menu-divider') };
export const Disclosure: Story = { render: () => renderElement('gt-disclosure', { open: true, title: 'Advanced options' }, 'Expanded content') };
export const PopupSurface: Story = { render: () => renderElement('gt-popup-surface', { open: true, variant: 'floating' }, 'Floating content') };
