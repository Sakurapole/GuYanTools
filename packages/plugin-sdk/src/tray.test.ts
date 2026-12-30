import { describe, expect, it } from 'vitest';
import { validateTrayContributions } from './tray';

const commandIds = new Map(['demo.open', 'demo.toggle'].map((id) => [id, { id, title: id }]));

describe('tray contributions', () => {
  it('accepts nested menus and collapsible cards with declared commands', () => {
    expect(() =>
      validateTrayContributions(
        {
          items: [
            {
              kind: 'submenu',
              id: 'demo',
              label: 'Demo',
              items: [
                { kind: 'item', id: 'open', label: 'Open', commandId: 'demo.open' },
                {
                  kind: 'card',
                  id: 'settings',
                  title: 'Settings',
                  collapsible: true,
                  controls: [
                    { kind: 'toggle', id: 'toggle', label: 'Enabled', commandId: 'demo.toggle' },
                  ],
                },
              ],
            },
          ],
        },
        commandIds,
        ['ui.tray', 'commands.execute']
      )
    ).not.toThrow();
  });

  it('rejects unapproved permissions, arbitrary style fields, and unknown commands', () => {
    expect(() =>
      validateTrayContributions(
        { items: [{ kind: 'item', id: 'open', label: 'Open', commandId: 'demo.missing' }] },
        commandIds,
        ['commands.execute']
      )
    ).toThrow('ui.tray');
    expect(() =>
      validateTrayContributions(
        {
          items: [
            {
              kind: 'item',
              id: 'open',
              label: 'Open',
              commandId: 'demo.open',
              style: { arbitraryCss: 'color:red' },
            },
          ],
        },
        commandIds,
        ['ui.tray', 'commands.execute']
      )
    ).toThrow('style');
  });
});
