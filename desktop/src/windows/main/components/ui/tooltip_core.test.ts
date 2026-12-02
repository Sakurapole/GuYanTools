import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTooltipController,
  normalizeTooltipOptions,
  type TooltipOptions,
} from './tooltip_core';

vi.mock('@guyantools/ui-core', () => ({ defineCustomElements: vi.fn() }));

describe('shared tooltip directive controller', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('preserves option defaults', () => {
    expect(normalizeTooltipOptions('Tip')).toEqual({
      content: 'Tip',
      placement: 'top',
      disabled: false,
      delay: 300,
      block: false,
    });
  });

  it('creates a shared element, updates it, handles keyboard focus, and cleans up', () => {
    vi.useFakeTimers();
    const trigger = document.createElement('button');
    const anchor = document.createElement('span');
    document.body.append(trigger, anchor);
    let options: TooltipOptions = { content: 'First', delay: 10, block: true };
    const controller = createTooltipController(
      trigger,
      () => options,
      () => anchor
    );
    const tooltip = document.querySelector('gt-tooltip')!;
    expect(tooltip.anchor).toBe(anchor);
    expect(document.querySelector('.ui-tooltip')).toBeNull();
    expect(trigger.hasAttribute('data-gt-tooltip-block')).toBe(true);

    trigger.dispatchEvent(new FocusEvent('focusin'));
    vi.advanceTimersByTime(10);
    expect(tooltip.open).toBe(true);
    options = { content: 'Updated', placement: 'right' };
    controller.sync();
    expect(tooltip.content).toBe('Updated');
    expect(tooltip.placement).toBe('right');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(tooltip.open).toBe(false);

    trigger.dispatchEvent(new MouseEvent('mouseenter'));
    options = { content: 'Disabled', disabled: true };
    controller.sync();
    vi.advanceTimersByTime(300);
    expect(tooltip.open).toBe(false);
    controller.destroy();
    expect(document.querySelector('gt-tooltip')).toBeNull();
    expect(trigger.hasAttribute('data-gt-tooltip-trigger')).toBe(false);
    trigger.dispatchEvent(new MouseEvent('mouseenter'));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a pending show during teardown and closes on pointer input', () => {
    vi.useFakeTimers();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    const controller = createTooltipController(trigger, () => ({ content: 'Tip', delay: 5 }));
    const tooltip = document.querySelector('gt-tooltip')!;
    trigger.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(5);
    expect(tooltip.open).toBe(true);
    document.dispatchEvent(new Event('pointerdown'));
    expect(tooltip.open).toBe(false);
    trigger.dispatchEvent(new MouseEvent('mouseenter'));
    controller.destroy();
    vi.advanceTimersByTime(5);
    expect(tooltip.open).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
