import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import UiFontPicker from '../../../../../../packages/ui-vue/src/components/UiFontPicker.vue';

vi.mock('@guyantools/ui-core', () => ({ defineCustomElements: (): void => undefined }));

describe('UiFontPicker compatibility bridge', () => {
  it('passes structural local font options and forwards selection', async () => {
    const wrapper = mount(UiFontPicker, {
      props: {
        modelValue: 'system-default',
        options: [{ label: 'Cascadia Code', value: 'Cascadia Code' }],
      },
    });
    const element = wrapper.find('gt-font-picker');
    expect(element.exists()).toBe(true);
    await element.trigger('gt-change', { detail: { value: 'Cascadia Code' } });
    expect(wrapper.emitted('update:modelValue')).toEqual([['Cascadia Code']]);
    wrapper.unmount();
  });
});
