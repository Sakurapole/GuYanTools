import type { Meta, StoryObj } from '@storybook/web-components-vite';
import { renderElement, storyContainer, withEvents } from './helpers';

const meta = { title: 'Forms and Selection' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const Input: Story = { render: () => renderElement('gt-input', { value: 'Workbench', placeholder: 'Type here' }) };
export const Textarea: Story = { render: () => renderElement('gt-textarea', { value: 'Longer notes', rows: 4, resize: 'vertical' }) };
export const Checkbox: Story = { render: () => renderElement('gt-checkbox', { checked: true, label: 'Enable notifications' }) };
export const Radio: Story = { render: () => storyContainer(renderElement('gt-radio', { checked: true, value: 'standard', name: 'mode' }, 'Standard')) };
export const Switch: Story = { render: () => renderElement('gt-switch', { checked: true, 'aria-label': 'Automatic sync' }) };
export const Tabs: Story = { render: () => renderElement('gt-tabs', { value: 'overview', items: [{ value: 'overview', label: 'Overview' }, { value: 'activity', label: 'Activity' }, { value: 'disabled', label: 'Disabled', disabled: true }] }) };
export const Select: Story = { render: () => renderElement('gt-select', { value: 'standard', placeholder: 'Choose a mode', options: [{ value: 'standard', label: 'Standard' }, { value: 'compact', label: 'Compact' }, { value: 'disabled', label: 'Disabled', disabled: true }] }) };
export const Range: Story = { render: () => renderElement('gt-range', { value: 42, min: 0, max: 100, step: 5, 'aria-label': 'Volume' }) };
export const SliderField: Story = { render: () => renderElement('gt-slider-field', { value: 42, min: 0, max: 100, step: 5, label: 'Volume', unit: '%' }) };
export const ColorPicker: Story = { render: () => renderElement('gt-color-picker', { value: '#66ccff', label: 'Accent', swatches: ['#66ccff', '#22c55e', '#f97316'], allowTransparent: true }) };
export const FileInput: Story = {
  render: () => {
    const input = renderElement('gt-file-input', { accept: '.json', multiple: false }) as HTMLElement & { open?: () => Promise<void> };
    const button = renderElement('gt-button', { variant: 'secondary' }, 'Choose JSON file');
    button.addEventListener('gt-click', () => void input.open?.());
    const wrapper = document.createElement('div');
    wrapper.append(button, input);
    return wrapper;
  },
};
export const SuggestInput: Story = { render: () => renderElement('gt-suggest-input', { value: '', suggestions: ['Home', 'Settings', 'Plugins'], placeholder: 'Search pages' }) };
export const FontPicker: Story = { render: () => renderElement('gt-font-picker', { value: 'Consolas', options: [{ value: 'Consolas', label: 'Consolas' }, { value: 'Inter', label: 'Inter' }, { value: 'Segoe UI', label: 'Segoe UI' }] }) };
export const DatePicker: Story = { render: () => renderElement('gt-date-picker', { value: '2026-11-14', clearable: true }) };
export const TimePicker: Story = { render: () => renderElement('gt-time-picker', { value: '09:30', minuteStep: 5 }) };
export const DateTimePicker: Story = { render: () => renderElement('gt-date-time-picker', { value: '2026-11-14T09:30', mode: 'datetime', minuteStep: 5 }) };
