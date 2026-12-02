import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import UiSuggestInput from '../../../../../../packages/ui-vue/src/components/UiSuggestInput.vue';

vi.mock('@guyantools/ui-core', () => ({ defineCustomElements: (): void => undefined }));

describe('UiSuggestInput compatibility bridge', () => {
  it('passes suggestions to the web component and forwards selected values once', async () => {
    const wrapper = mount(UiSuggestInput, {
      props: { modelValue: '', suggestions: ['Documents', 'Downloads'] },
    });
    const element = wrapper.find('gt-suggest-input');
    expect(element.exists()).toBe(true);
    await element.trigger('gt-select', { detail: { value: 'Downloads' } });
    expect(wrapper.emitted('select')).toEqual([['Downloads']]);
    await element.trigger('gt-input', { detail: { value: 'Downloads' } });
    expect(wrapper.emitted('update:modelValue')).toEqual([['Downloads']]);
    expect(wrapper.emitted('change')).toEqual([['Downloads']]);
    wrapper.unmount();
  });
});
