import { describe, expect, it } from 'vitest';
import { h, render } from '@stencil/vitest';
import './gt-panel-header/gt-panel-header';
import './gt-toolbar/gt-toolbar';
import './gt-setting-row/gt-setting-row';
import './gt-tag-chip/gt-tag-chip';
import './gt-link/gt-link';
import './gt-file-icon/gt-file-icon';
import './gt-file-input/gt-file-input';
import './gt-color-picker/gt-color-picker';
import './gt-input/gt-input';
import './gt-suggest-input/gt-suggest-input';
import './gt-font-picker/gt-font-picker';

describe('migrated browser primitives', () => {
  it('preserves semantic layout slots and settings values including zero', async () => {
    const { root: header } = await render(
      <gt-panel-header heading="Files" subtitle="Local">
        <button slot="actions">Add</button>
      </gt-panel-header>
    );
    expect(header.shadowRoot?.querySelector('h3')?.textContent).toBe('Files');
    expect(header.shadowRoot?.querySelector('slot[name="actions"]')).not.toBeNull();
    const { root: row } = await render(<gt-setting-row label="Count" value={0} />);
    expect(row.shadowRoot?.querySelector('[part="value"]')?.textContent).toBe('0');
    const { root: toolbar } = await render(
      <gt-toolbar density="compact" wrap>
        <button slot="trailing">Save</button>
      </gt-toolbar>
    );
    expect(toolbar.shadowRoot?.querySelector('slot[name="trailing"]')).not.toBeNull();
  });

  it('removes chips without bubbling a click to the surrounding row', async () => {
    const { root, spyOnEvent } = await render(<gt-tag-chip label="Images" removable />);
    const remove = spyOnEvent('gt-remove');
    let clicked = false;
    root.addEventListener('click', () => {
      clicked = true;
    });
    root.shadowRoot?.querySelector('button')?.click();
    expect(remove.events).toHaveLength(1);
    expect(clicked).toBe(false);
  });

  it('keeps native link navigation attributes and file type semantics', async () => {
    const { root: link } = await render(
      <gt-link href="https://example.com" target="_blank" rel="noreferrer">
        Docs
      </gt-link>
    );
    expect(link.shadowRoot?.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
    const { root: icon } = await render(<gt-file-icon name="PHOTO.PNG" />);
    expect(icon.shadowRoot?.querySelector('[data-type="image"] svg')).not.toBeNull();
  });

  it('preserves the original file change event and public input access', async () => {
    const { root, spyOnEvent } = await render(<gt-file-input accept="image/*" multiple />);
    const input = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    const change = spyOnEvent('gt-change');
    const event = new Event('change', { bubbles: true });
    input.dispatchEvent(event);
    expect(change.events[0].detail.event).toBe(event);
    expect(event.target).toBe(input);
    expect(await (root as any).getInput()).toBe(input);
    await (root as any).clear();
    expect(input.value).toBe('');
  });

  it('normalizes native color values and commits deduplicated transparent swatches', async () => {
    const { root, spyOnEvent } = await render(
      <gt-color-picker value="#abc" allowTransparent swatches={['#abc', '#abc']} />
    );
    expect((root.shadowRoot?.querySelector('input[type="color"]') as HTMLInputElement).value).toBe(
      '#aabbcc'
    );
    expect(root.shadowRoot?.querySelectorAll('[role="option"]')).toHaveLength(2);
    const change = spyOnEvent('gt-change');
    root.shadowRoot?.querySelector<HTMLButtonElement>('[data-value="transparent"]')?.click();
    expect(change).toHaveReceivedEventDetail({ value: 'transparent' });
  });

  it('commits a nested color text edit only once', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(<gt-color-picker value="#fff" />);
    const field = root.shadowRoot?.querySelector<HTMLElement>('gt-input') as HTMLElement;
    const control = field.shadowRoot?.querySelector('input') as HTMLInputElement;
    const change = spyOnEvent('gt-change');
    control.value = '#112233';
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
    await waitForChanges();
    expect(change.events).toHaveLength(1);
    expect(change).toHaveReceivedEventDetail({ value: '#112233' });
  });

  it('ports suggestions to body, selects by keyboard, and cleans up on disconnect', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-suggest-input suggestions={['Documents', '', 'Documents', 'Downloads']} />
    );
    const input = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    input.dispatchEvent(new FocusEvent('focus'));
    await waitForChanges();
    expect(document.body.querySelectorAll('[data-gt-suggest-panel] [role="option"]')).toHaveLength(
      2
    );
    expect(root.shadowRoot?.querySelector('[role="listbox"]')).toBeNull();
    const select = spyOnEvent('gt-select');
    const currentInput = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    currentInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    currentInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(select).toHaveReceivedEventDetail({ value: 'Downloads' });
    root.remove();
    expect(document.body.querySelector('[data-gt-suggest-panel]')).toBeNull();
  });

  it('preserves native text attributes and reconnects suggestion keyboard behavior', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-suggest-input suggestions={['A', 'B']} />
    );
    const element = root as unknown as {
      spellCheck: boolean | 'false' | undefined;
      autoCorrect: string | undefined;
    };
    element.spellCheck = false;
    element.autoCorrect = 'off';
    await waitForChanges();
    let input = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(input.getAttribute('autocorrect')).toBe('off');
    element.spellCheck = true;
    element.autoCorrect = 'on';
    await waitForChanges();
    input = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('spellcheck')).toBe('true');
    expect(input.getAttribute('autocorrect')).toBe('on');
    element.spellCheck = undefined;
    element.autoCorrect = undefined;
    await waitForChanges();
    input = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    expect(input.hasAttribute('spellcheck')).toBe(false);
    expect(input.hasAttribute('autocorrect')).toBe(false);
    element.spellCheck = 'false';
    element.autoCorrect = 'off';
    await waitForChanges();
    input = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(input.getAttribute('autocorrect')).toBe('off');
    input.dispatchEvent(new FocusEvent('focus'));
    await waitForChanges();
    root.remove();
    expect(document.body.querySelector('[data-gt-suggest-panel]')).toBeNull();
    document.body.append(root);
    await waitForChanges();
    input = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    input.dispatchEvent(new FocusEvent('focus'));
    await waitForChanges();
    const currentInput = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    const select = spyOnEvent('gt-select');
    currentInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(select).toHaveReceivedEventDetail({ value: 'A' });
    root.remove();
  });

  it('filters fonts by label and never commits arbitrary typed text', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-font-picker
        value="default"
        options={[
          { label: 'Default', value: 'default' },
          { label: 'Cascadia Code', value: 'Cascadia Code' },
          { label: 'Consolas', value: 'Consolas' },
        ]}
      />
    );
    const input = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    input.dispatchEvent(new FocusEvent('focus'));
    input.value = 'cas';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await waitForChanges();
    expect(document.body.querySelectorAll('[data-gt-font-panel] [role="option"]')).toHaveLength(1);
    const change = spyOnEvent('gt-change');
    const currentInput = root.shadowRoot?.querySelector('input') as HTMLInputElement;
    currentInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(change).toHaveReceivedEventDetail({ value: 'Cascadia Code' });
    currentInput.dispatchEvent(new FocusEvent('focus'));
    currentInput.value = 'unknown';
    currentInput.dispatchEvent(new Event('input', { bubbles: true }));
    currentInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(change.events).toHaveLength(1);
    root.remove();
    expect(document.body.querySelector('[data-gt-font-panel]')).toBeNull();
  });
});
