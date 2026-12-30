import { describe, expect, it } from 'vitest';
import type { PluginTrayCard } from '@guyantools/plugin-sdk';
import { resolveTrayInvocation, trayCommandState } from './tray_commands';

const card: PluginTrayCard = {
  kind: 'card',
  id: 'settings',
  title: 'Settings',
  stateCommandId: 'demo.read',
  controls: [
    { kind: 'toggle', id: 'enabled', label: 'Enabled', commandId: 'demo.set' },
    { kind: 'slider', id: 'opacity', label: 'Opacity', commandId: 'demo.set', min: 10, max: 100 },
  ],
};

describe('tray command routing', () => {
  it('resolves a card state command and filters returned values to declared controls', () => {
    const invocation = resolveTrayInvocation([card], 'settings');
    expect(invocation).toMatchObject({ commandId: 'demo.read', read: true });
    expect(
      trayCommandState(invocation!, { enabled: true, opacity: 80, privateKey: 'hidden' })
    ).toEqual({
      enabled: true,
      opacity: 80,
    });
  });

  it('rejects values outside the control declaration', () => {
    expect(() => resolveTrayInvocation([card], 'opacity', 101)).toThrow('Invalid tray value');
    const read = resolveTrayInvocation([card], 'settings')!;
    expect(() => trayCommandState(read, { enabled: 'yes' })).toThrow('Invalid tray state');
  });
});
