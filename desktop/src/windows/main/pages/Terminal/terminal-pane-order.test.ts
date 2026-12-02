import { describe, expect, it } from 'vitest';
import { reconcilePaneOrder } from './terminal-pane-order';

describe('reconcilePaneOrder', () => {
  it('keeps an auto-reconnected SSH pane in its previous position', () => {
    expect(
      reconcilePaneOrder(
        ['ssh:alpha-old', 'ssh:beta', 'ssh:gamma', 'ssh:alpha-new'],
        ['ssh:beta', 'ssh:gamma', 'ssh:alpha-new'],
        { 'ssh:alpha-old': 'ssh:alpha-new' }
      )
    ).toEqual(['ssh:alpha-new', 'ssh:beta', 'ssh:gamma']);
  });

  it('appends a genuinely new pane without changing existing order', () => {
    expect(
      reconcilePaneOrder(['ssh:alpha', 'ssh:beta'], ['ssh:alpha', 'ssh:beta', 'ssh:gamma'])
    ).toEqual(['ssh:alpha', 'ssh:beta', 'ssh:gamma']);
  });
});
