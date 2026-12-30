import { describe, expect, it, vi } from 'vitest';
import { h, render } from '@stencil/vitest';
import './gt-tabs';

const items = [
  { value: 'one', label: 'One' },
  { value: 'disabled', label: 'Disabled', disabled: true },
  { value: 'three', label: 'Three' },
];

describe('tabs indicator', () => {
  it('scales the full tab list down to the selected button at fractional pixel widths', async () => {
    const { root, waitForChanges } = await render(<gt-tabs items={items} value="one" />);
    const list = root.shadowRoot!.querySelector<HTMLElement>('[role="tablist"]')!;
    const tab = list.querySelector<HTMLButtonElement>('[data-value="three"]')!;
    Object.defineProperty(list, 'clientLeft', { value: 0 });
    list.getBoundingClientRect = () => ({ left: 20, width: 358.5 }) as DOMRect;
    tab.getBoundingClientRect = () => ({ left: 288.875, width: 89.625 }) as DOMRect;
    tab.click();
    await waitForChanges();

    const indicator = list.querySelector<HTMLElement>('[part="indicator"]')!;
    expect(indicator.style.width).toBe('100%');
    expect(indicator.style.transform).toBe('translate3d(75%, 0, 0) scaleX(0.25)');
  });
});

describe('tabs keyboard navigation', () => {
  it('keeps one tab stop and selects enabled tabs with arrows, Home and End', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-tabs items={items} value="one" />
    );
    const change = spyOnEvent('gt-change');
    const buttons = Array.from(root.shadowRoot!.querySelectorAll('button'));
    const focus = buttons.map((button) => vi.spyOn(button, 'focus'));
    expect(buttons.map((button) => button.tabIndex)).toEqual([0, -1, -1]);
    for (const [from, key, expected] of [
      [0, 'ArrowRight', 2],
      [2, 'ArrowRight', 0],
      [0, 'End', 2],
      [2, 'Home', 0],
      [0, 'ArrowLeft', 2],
    ] as const) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      buttons[from].dispatchEvent(event);
      await waitForChanges();
      expect(event.defaultPrevented).toBe(true);
      expect((root as unknown as { value: string }).value).toBe(items[expected].value);
      expect(buttons[expected].getAttribute('aria-selected')).toBe('true');
      expect(buttons.filter((button) => button.tabIndex === 0)).toEqual([buttons[expected]]);
      expect(focus[expected]).toHaveBeenCalled();
    }
    expect(change.events).toHaveLength(5);
  });

  it('uses the first enabled tab when no value is selected and leaves unrelated keys alone', async () => {
    const { root, waitForChanges } = await render(
      <gt-tabs items={items.slice(1)} value="missing" />
    );
    const buttons = Array.from(root.shadowRoot!.querySelectorAll('button'));
    expect(buttons.map((button) => button.tabIndex)).toEqual([-1, 0]);
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    buttons[1].dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    (root as unknown as { value: string }).value = 'three';
    await waitForChanges();
    expect(buttons[1].getAttribute('aria-selected')).toBe('true');
  });

  it('reconnects keyboard navigation once and leaves disabled-only lists outside the tab order', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-tabs items={items} value="one" />
    );
    const change = spyOnEvent('gt-change');
    const container = root.parentElement!;
    root.remove();
    container.append(root);
    await waitForChanges();
    root.shadowRoot
      ?.querySelector('button')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    await waitForChanges();
    expect(change.events).toHaveLength(1);
    expect((root as unknown as { value: string }).value).toBe('three');
    (root as unknown as { items: typeof items }).items = [items[1]];
    await waitForChanges();
    expect(root.shadowRoot?.querySelector('button')?.tabIndex).toBe(-1);
  });
});
