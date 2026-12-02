import type { Meta, StoryObj } from '@storybook/web-components-vite';
import { renderElement, storyContainer } from './helpers';

const meta = { title: 'Structured and Utility' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const TagChip: Story = { render: () => renderElement('gt-tag-chip', { label: 'Connected', color: '#10b981', removable: true }) };
export const Link: Story = { render: () => renderElement('gt-link', { href: 'https://example.com', target: '_blank', rel: 'noreferrer' }, 'Open documentation') };
export const FileIcon: Story = { render: () => renderElement('gt-file-icon', { name: 'settings.json' }) };
export const Tree: Story = { render: () => storyContainer(renderElement('gt-tree', { nodes: [{ id: 'root', label: 'Workspace', kind: 'folder', children: [{ id: 'child', label: 'Config file', kind: 'file' }] }], expandedIds: ['root'] })) };
export const TreeNodeItem: Story = {
  render: () => {
    const wrapper = storyContainer(
      renderElement('gt-tree-node-item', {
        node: { id: 'root', label: 'Workspace', kind: 'folder', children: [{ id: 'child', label: 'Config file' }] },
        expandedIds: ['root'],
      }),
    );
    wrapper.setAttribute('role', 'tree');
    return wrapper;
  },
};
export const TransferBox: Story = { render: () => storyContainer(renderElement('gt-transfer-box', { items: [{ key: 'one', label: 'First' }, { key: 'two', label: 'Pinned', locked: true }, { key: 'three', label: 'Disabled', disabled: true }], modelValue: ['two'] }), 'min(100%, 760px)') };
