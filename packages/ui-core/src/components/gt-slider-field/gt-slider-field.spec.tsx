import { describe, expect, it } from 'vitest';
import { h } from '@stencil/core';
import { render } from '@stencil/vitest';
import './gt-slider-field';

describe('gt-slider-field', () => {
  it('renders a labelled range with formatted value and emits numeric changes', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-slider-field label="透明度" value={42} min={0} max={100} step={1} unit="%" />
    );
    const input = root.shadowRoot
      ?.querySelector('gt-range')
      ?.shadowRoot?.querySelector('input') as HTMLInputElement;
    const change = spyOnEvent('gt-change');

    expect(root.shadowRoot?.querySelector('[part="label"]')?.textContent).toBe('透明度');
    expect(root.shadowRoot?.querySelector('[part="value"]')?.textContent).toBe('42%');
    input.value = '55';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await waitForChanges();

    expect(change).toHaveReceivedEventDetail({ value: 55 });
    expect(change.events).toHaveLength(1);
    expect((root as unknown as { value: number }).value).toBe(55);
    expect(root.shadowRoot?.querySelector('gt-range')).not.toBeNull();
  });

  it('rebinds nested range changes after disconnect and reconnect', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(<gt-slider-field value={10} />);
    root.remove();
    document.body.append(root);
    await waitForChanges();
    const input = root.shadowRoot
      ?.querySelector('gt-range')
      ?.shadowRoot?.querySelector('input') as HTMLInputElement;
    const change = spyOnEvent('gt-change');
    input.value = '35';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await waitForChanges();
    expect(change.events).toHaveLength(1);
    expect(change).toHaveReceivedEventDetail({ value: 35 });
    expect((root as unknown as { value: number }).value).toBe(35);
  });

  it('offers label and value slots with existing text fallbacks and exported range parts', async () => {
    const { root } = await render(
      <gt-slider-field label="Opacity" value={40} unit="%">
        <strong slot="label">Custom label</strong>
        <em slot="value">Custom value</em>
      </gt-slider-field>
    );
    expect(root.shadowRoot?.querySelector('slot[name="label"]')?.textContent).toBe('Opacity');
    expect(root.shadowRoot?.querySelector('slot[name="value"]')?.textContent).toBe('40%');
    expect(root.shadowRoot?.querySelector('[part="label"]')?.hasAttribute('hidden')).toBe(false);
    expect(root.shadowRoot?.querySelector('gt-range')?.getAttribute('exportparts')).toBe(
      'track, fill, input, thumb'
    );
    const { root: customOnly } = await render(
      <gt-slider-field>
        <span slot="label">Only slot</span>
      </gt-slider-field>
    );
    expect(customOnly.shadowRoot?.querySelector('[part="label"]')?.hasAttribute('hidden')).toBe(
      false
    );
    const { root: empty } = await render(<gt-slider-field />);
    expect(empty.shadowRoot?.querySelector('[part="label"]')?.hasAttribute('hidden')).toBe(true);
  });

  it('prefers value-text and propagates disabled and aria label', async () => {
    const { root } = await render(
      <gt-slider-field value={25} valueText="自动" disabled ariaLabel="自动调节" />
    );
    expect(root.shadowRoot?.querySelector('[part="value"]')?.textContent).toBe('自动');
    const range = root.shadowRoot?.querySelector('gt-range');
    expect(range?.getAttribute('disabled')).not.toBeNull();
    expect(range?.getAttribute('aria-label')).toBe('自动调节');
  });
});
