import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveLocalTerminalAppearance } from './terminal-profile-appearance';

const pageSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Terminal/TerminalPage.vue'),
  'utf8'
);

describe('local terminal profile section', () => {
  it('exposes an accessible toggle and an animated collapsible list', () => {
    expect(pageSource).toContain('localProfilesExpanded');
    expect(pageSource).toContain(':aria-expanded="localProfilesExpanded"');
    expect(pageSource).toContain('terminal-sidebar__config-list-body');
    expect(pageSource).toContain('terminal-sidebar__config-list-body--collapsed');
  });

  it('keeps an explicitly cleared profile background empty instead of restoring the global image', () => {
    const globalBackground = {
      type: 'image' as const,
      color: '',
      image: 'app://terminal-profile-assets/previous.png',
      video: '',
      style: {},
    };
    const profile = {
      id: 'local:powershell',
      label: 'PowerShell',
      command: 'powershell.exe',
      args: [] as string[],
      isDefault: true,
      appearance: {
        fontFamily: '',
        fontSize: 14,
        fontWeight: 400,
        backgroundMode: 'profile' as const,
        background: { type: 'color' as const, color: '', image: '', video: '', style: {} },
      },
    };

    expect(resolveLocalTerminalAppearance(profile, globalBackground, 'Consolas').background).toEqual(
      profile.appearance.background
    );
  });

  it('keeps profiles configured to use the global background following later global changes', () => {
    const globalBackground = {
      type: 'image' as const,
      color: '',
      image: 'app://terminal-profile-assets/current.png',
      video: '',
      style: {},
    };
    const profile = {
      id: 'local:powershell',
      label: 'PowerShell',
      command: 'powershell.exe',
      args: [] as string[],
      isDefault: true,
      appearance: {
        fontFamily: '',
        fontSize: 14,
        fontWeight: 400,
        backgroundMode: 'global' as const,
        background: { type: 'image' as const, color: '', image: 'app://terminal-profile-assets/old.png', video: '', style: {} },
      },
    };

    expect(resolveLocalTerminalAppearance(profile, globalBackground, 'Consolas').background).toEqual(
      globalBackground
    );
  });
});
