import { describe, expect, it } from 'vitest';
import {
  getPageIcon,
  getPageKeepAlive,
  type PageManagementConfig,
} from './page_management';

describe('page management configuration', () => {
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
});
