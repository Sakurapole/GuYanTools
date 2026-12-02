import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import UiSliderField from '../src/components/UiSliderField.vue';
vi.mock('../src/register', () => ({ ensureGuYanElements: (): void => undefined }));

describe('UiSliderField compatibility bridge', () => {
  it('forwards label/value slots and emits each model update once', async () => {
    const wrapper = mount(UiSliderField, {
      props: { modelValue: 20, label: 'Opacity', unit: '%' },
      slots: { label: '<strong>Custom label</strong>', value: '<em>Custom value</em>' },
    });
    expect(wrapper.find('[slot="label"]').text()).toBe('Custom label');
    expect(wrapper.find('[slot="value"]').text()).toBe('Custom value');
    await wrapper.find('gt-slider-field').trigger('gt-change', { detail: { value: 35 } });
    expect(wrapper.emitted('update:modelValue')).toEqual([[35]]);
    expect(wrapper.emitted('change')).toEqual([[35]]);
    wrapper.unmount();
  });

  it('keeps text fallbacks available when no named slots are supplied', () => {
    const wrapper = mount(UiSliderField, {
      props: { modelValue: 20, label: 'Opacity', valueText: 'Automatic' },
    });
    expect(wrapper.find('[slot="label"]').exists()).toBe(false);
    expect(wrapper.find('[slot="value"]').exists()).toBe(false);
    expect(wrapper.find('gt-slider-field').attributes('label')).toBe('Opacity');
    expect(wrapper.find('gt-slider-field').attributes('value-text')).toBe('Automatic');
    wrapper.unmount();
  });
});
