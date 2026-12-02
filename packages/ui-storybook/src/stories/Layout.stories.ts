import type { Meta, StoryObj } from '@storybook/web-components-vite';
import { renderElement, storyContainer } from './helpers';

const meta = { title: 'Layout' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const PanelHeader: Story = { render: () => renderElement('gt-panel-header', { heading: 'Files', subtitle: 'Local workspace' }, '<gt-button slot="actions" size="sm">Add</gt-button>') };
export const Toolbar: Story = { render: () => renderElement('gt-toolbar', { density: 'compact', wrap: true }, '<gt-button slot="leading" size="sm">New</gt-button><gt-button slot="trailing" size="sm">Refresh</gt-button>') };
export const SettingRow: Story = { render: () => renderElement('gt-setting-row', { label: 'Automatic sync', hint: 'Sync recent configuration', value: 'Enabled' }, '<gt-switch slot="control" checked aria-label="Automatic sync"></gt-switch>') };
export const Scrollbar: Story = { render: () => storyContainer(renderElement('gt-scrollbar', { x: false, y: true, 'show-on-hover': false }, '<div style="height: 260px;padding:8px">Scrollable content</div>')) };
