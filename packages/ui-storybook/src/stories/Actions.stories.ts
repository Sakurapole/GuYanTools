import type { Meta, StoryObj } from '@storybook/web-components-vite';
import { renderElement, storyContainer, withEvents } from './helpers';

const meta = { title: 'Actions and Feedback' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const Button: Story = {
  args: { variant: 'primary', label: 'Save changes', disabled: false },
  argTypes: {
    variant: { control: 'select', options: ['primary', 'secondary', 'ghost', 'danger'] },
    size: { control: 'select', options: ['sm', 'md', 'lg'] },
    disabled: { control: 'boolean' },
    active: { control: 'boolean' },
  },
  render: (args) => withEvents(renderElement('gt-button', args, String(args.label ?? 'Save changes')), args),
};

export const IconButton: Story = {
  args: { label: 'Add item', title: 'Add item' },
  render: (args) => withEvents(renderElement('gt-icon-button', args, '+'), args),
};

export const Card: Story = {
  render: () => renderElement('gt-card', { padding: 'md', radius: 'md' }, '<strong slot="header">Connection status</strong><span>Saved locally.</span><small slot="footer">Just now</small>'),
};

export const Field: Story = {
  render: () => renderElement('gt-field', { label: 'Display name', required: true, hint: 'Used by the workspace.' }, '<gt-input value="Workbench"></gt-input>'),
};

export const EmptyState: Story = {
  render: () => renderElement('gt-empty-state', { title: 'No components', description: 'Choose a story to begin.' }, '<gt-button slot="actions" size="sm">Create component</gt-button>'),
};

export const StateCard: Story = {
  render: () => storyContainer(renderElement('gt-state-card', { state: 'loading', title: 'Restoring workspace', description: 'Loading saved layout.' })),
};
