import { mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import UiSuggestInput from '../src/components/UiSuggestInput.vue';
import UiFontPicker from '../src/components/UiFontPicker.vue';
import UiColorPicker from '../src/components/UiColorPicker.vue';

async function settle(): Promise<void> {
  await nextTick();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
const wrappers: Array<{ unmount: () => void }> = [];
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  document.body.replaceChildren();
});

describe('Vue reactive collections with built Stencil elements', () => {
  it('refreshes an open suggestion popup after in-place push and splice', async () => {
    const suggestions = reactive(['Documents']);
    const wrapper = mount(UiSuggestInput, {
      props: { modelValue: '', suggestions },
      attachTo: document.body,
    });
    wrappers.push(wrapper);
    await settle();
    const host = wrapper.find('gt-suggest-input').element;
    const input = host.shadowRoot?.querySelector('input') as HTMLInputElement;
    expect(input).not.toBeNull();
    input.dispatchEvent(new FocusEvent('focus'));
    await settle();
    expect(document.body.querySelectorAll('[data-gt-suggest-panel] [role="option"]')).toHaveLength(
      1
    );
    suggestions.push('Downloads');
    await settle();
    expect(document.body.querySelectorAll('[data-gt-suggest-panel] [role="option"]')).toHaveLength(
      2
    );
    suggestions.splice(0, 1);
    await settle();
    expect(
      document.body.querySelector('[data-gt-suggest-panel] [role="option"]')?.textContent
    ).toBe('Downloads');
  });

  it('refreshes font labels and searchable options after in-place field edits', async () => {
    const options = reactive([{ label: 'Cascadia Code', value: 'Cascadia Code' }]);
    const wrapper = mount(UiFontPicker, {
      props: { modelValue: '', options },
      attachTo: document.body,
    });
    wrappers.push(wrapper);
    await settle();
    const input = wrapper
      .find('gt-font-picker')
      .element.shadowRoot?.querySelector('input') as HTMLInputElement;
    input.dispatchEvent(new FocusEvent('focus'));
    await settle();
    expect(document.body.querySelector('[data-gt-font-panel] [role="option"]')?.textContent).toBe(
      'Cascadia Code'
    );
    options[0].label = 'Cascadia Mono';
    options[0].value = 'Cascadia Mono';
    await settle();
    expect(document.body.querySelector('[data-gt-font-panel] [role="option"]')?.textContent).toBe(
      'Cascadia Mono'
    );
    options.push({ label: 'Consolas', value: 'Consolas' });
    await settle();
    expect(document.body.querySelectorAll('[data-gt-font-panel] [role="option"]')).toHaveLength(2);
  });

  it('refreshes swatches after an in-place push and replacement', async () => {
    const swatches = reactive(['#112233']);
    const wrapper = mount(UiColorPicker, {
      props: { modelValue: '', swatches },
      attachTo: document.body,
    });
    wrappers.push(wrapper);
    await settle();
    const host = wrapper.find('gt-color-picker').element;
    expect(host.shadowRoot?.querySelectorAll('[role="option"]')).toHaveLength(1);
    swatches.push('#445566');
    await settle();
    expect(host.shadowRoot?.querySelectorAll('[role="option"]')).toHaveLength(2);
    swatches.splice(0, 1, '#aabbcc');
    await settle();
    expect(host.shadowRoot?.querySelector('[data-value="#aabbcc"]')).not.toBeNull();
    expect(host.shadowRoot?.querySelector('[data-value="#112233"]')).toBeNull();
  });
});
