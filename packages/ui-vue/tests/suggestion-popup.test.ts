import { afterEach, describe, expect, it } from 'vitest';
import { SuggestionPopup } from '../../ui-core/src/components/gt-suggest-input/suggestion-popup';

afterEach(() => document.body.replaceChildren());

function setup() {
  const host = document.createElement('div');
  const input = document.createElement('input');
  host.append(input);
  document.body.append(host);
  return { host, input };
}

describe('editable suggestion browser portal', () => {
  it('flips above a low anchor, clamps its right edge, and repositions after resize', () => {
    const { host, input } = setup();
    let rect = {
      left: window.innerWidth - 24,
      top: window.innerHeight - 50,
      right: window.innerWidth + 176,
      bottom: window.innerHeight - 14,
      width: 200,
      height: 36,
    };
    host.getBoundingClientRect = () => rect as DOMRect;
    const popup = new SuggestionPopup(
      host,
      input,
      'font',
      () => undefined,
      () => undefined
    );
    popup.show(
      [
        { label: 'A', value: 'A' },
        { label: 'B', value: 'B' },
      ],
      0
    );
    const panel = document.body.querySelector<HTMLElement>('[data-gt-font-panel] [part="panel"]')!;
    expect(panel.style.position).toBe('fixed');
    expect(
      Number.parseFloat(panel.style.left) + Number.parseFloat(panel.style.width)
    ).toBeLessThanOrEqual(window.innerWidth - 8);
    expect(Number.parseFloat(panel.style.top)).toBeLessThan(rect.top);
    expect(panel.dataset.placement).toBe('top');
    rect = { left: 20, top: 20, right: 220, bottom: 56, width: 200, height: 36 };
    window.dispatchEvent(new Event('resize'));
    expect(panel.dataset.placement).toBe('bottom');
    expect(panel.style.top).toBe('62px');
    popup.destroy();
    expect(document.body.querySelector('[data-gt-font-panel]')).toBeNull();
  });

  it('keeps panel interactions inside and removes outside listeners on close', () => {
    const { host, input } = setup();
    let closed = 0;
    const popup = new SuggestionPopup(
      host,
      input,
      'suggest',
      () => undefined,
      () => {
        closed++;
        popup.destroy();
      }
    );
    popup.show([{ label: 'Documents', value: 'Documents' }], 0);
    const option = document.body.querySelector('[data-gt-suggest-panel] [role="option"]')!;
    const pointer = new MouseEvent('pointerdown', {
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    option.dispatchEvent(pointer);
    expect(pointer.defaultPrevented).toBe(true);
    expect(closed).toBe(0);
    document.body
      .querySelector('[data-gt-suggest-panel] [part="layer"]')!
      .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(closed).toBe(1);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(closed).toBe(1);
  });

  it('updates accessible highlights, wraps suggestions, clamps font movement, and commits the active option', () => {
    const { host, input } = setup();
    const selected: string[] = [];
    const popup = new SuggestionPopup(
      host,
      input,
      'suggest',
      (option) => selected.push(option.value),
      () => undefined
    );
    popup.show(
      [
        { label: 'A', value: 'a' },
        { label: 'B', value: 'b' },
      ],
      0
    );
    popup.move(-1, true);
    expect(input.getAttribute('aria-activedescendant')).toBe(`${popup.id}-1`);
    popup.selectActive();
    expect(selected).toEqual(['b']);
    popup.move(1, false);
    expect(popup.highlightedIndex).toBe(1);
    popup.show([], 0, '', '没有找到匹配的本机字体');
    expect(popup.selectActive()).toBe(false);
    expect(document.body.querySelector('[part="hint"]')?.textContent).toBe(
      '没有找到匹配的本机字体'
    );
    popup.destroy();
  });
});
