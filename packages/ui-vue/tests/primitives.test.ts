import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import UiFileInput from '../src/components/UiFileInput.vue';
import UiColorPicker from '../src/components/UiColorPicker.vue';
import UiToolbar from '../src/components/UiToolbar.vue';
vi.mock('@guyantools/ui-core', () => ({ defineCustomElements: () => undefined }));

describe('migrated primitive compatibility', () => {
  it('preserves synchronous file access, click, clear, inputRef and original Event payload', async () => {
    const wrapper = mount(UiFileInput, { props: { accept: 'image/*', multiple: true } });
    const host = wrapper.find('gt-file-input').element;
    const shadow = host.attachShadow({ mode: 'open' });
    const input = document.createElement('input');
    input.type = 'file';
    shadow.append(input);
    const exposed = wrapper.vm as unknown as {
      inputRef: HTMLInputElement;
      files: () => FileList | null;
      click: () => void;
      clear: () => void;
    };
    expect(exposed.inputRef).toBe(input);
    expect(exposed.files()).toBe(input.files);
    let clicks = 0;
    input.addEventListener('click', (event) => {
      event.preventDefault();
      clicks++;
    });
    exposed.click();
    exposed.clear();
    expect(clicks).toBe(1);
    expect(input.value).toBe('');
    const original = new Event('change');
    await wrapper.find('gt-file-input').trigger('gt-change', { detail: { event: original } });
    expect(wrapper.emitted('change')?.[0][0]).toBe(original);
    wrapper.unmount();
  });

  it('emits one update and one change for a color selection', async () => {
    const wrapper = mount(UiColorPicker, {
      props: { modelValue: '#fff', swatches: ['transparent'] },
    });
    await wrapper
      .find('gt-color-picker')
      .trigger('gt-change', { detail: { value: 'transparent' } });
    expect(wrapper.emitted('update:modelValue')).toEqual([['transparent']]);
    expect(wrapper.emitted('change')).toEqual([['transparent']]);
    wrapper.unmount();
  });

  it('forwards toolbar groups to their named slots', () => {
    const wrapper = mount(UiToolbar, {
      slots: {
        leading: '<button>Back</button>',
        default: '<button>Open</button>',
        trailing: '<button>Save</button>',
      },
    });
    expect(wrapper.find('[slot="leading"]').text()).toBe('Back');
    expect(wrapper.find('[slot="trailing"]').text()).toBe('Save');
    expect(wrapper.find('gt-toolbar').text()).toContain('Open');
    wrapper.unmount();
  });
});
