import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_INTERNAL_FUNCTIONS } from '@/contracts/app_config';
import {
  getPageCardRadiusStyle,
  getPageIcon,
  getPageKeepAlive,
  type PageManagementConfig,
} from './page_management';

describe('page management configuration', () => {
  it('overrides both card tokens only on the configured page, including zero', () => {
    const config: PageManagementConfig = {
      pages: {
        '/home': { cardRadius: 0 },
        '/terminal': { cardRadius: 23 },
        '/settings': { cardRadius: null },
      },
    };
    expect(getPageCardRadiusStyle('/home', config)).toEqual({
      '--ui-layout-card-radius': '0px',
      '--ui-card-board-radius': '0px',
    });
    expect(getPageCardRadiusStyle('/terminal', config)).toEqual({
      '--ui-layout-card-radius': '23px',
      '--ui-card-board-radius': '23px',
    });
    expect(getPageCardRadiusStyle('/settings', config)).toBeUndefined();
    expect(getPageCardRadiusStyle('/music', config)).toBeUndefined();
  });

  it('uses the configured image icon and keep-alive state for a page', () => {
    const config: PageManagementConfig = {
      pages: {
        knowledge: {
          icon: 'image:data:image/png;base64,abc',
          keepAlive: false,
        },
      },
    };

    expect(getPageIcon('knowledge', config, 'knowledge')).toBe(
      'image:data:image/png;base64,abc'
    );
    expect(getPageKeepAlive('knowledge', config, true)).toBe(false);
  });

  it('falls back to the route default when a page has no override', () => {
    const config: PageManagementConfig = { pages: {} };

    expect(getPageIcon('terminal', config, 'terminal')).toBe('terminal');
    expect(getPageKeepAlive('terminal', config, false)).toBe(false);
  });

  it('imports APP_INTERNAL_FUNCTIONS in Settings.vue for pageManagementRows', () => {
    const settingsSource = readFileSync(
      resolve(__dirname, './pages/Settings.vue'),
      'utf8'
    );

    expect(settingsSource).toMatch(
      /import\s*\{[\s\S]*?\bAPP_INTERNAL_FUNCTIONS\b[\s\S]*?\}\s*from\s*['"]@\/contracts\/app_config['"]/
    );
    expect(settingsSource).toContain('APP_INTERNAL_FUNCTIONS.filter(');
  });

  it('registers the music page as a fixed internal entry', () => {
    expect(APP_INTERNAL_FUNCTIONS).toContainEqual(
      expect.objectContaining({
        id: 'music',
        label: '音乐',
        route: '/music',
      })
    );
  });
});
