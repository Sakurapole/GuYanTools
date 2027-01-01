import { expect, it, vi } from 'vitest';
import { APP_INTERNAL_FUNCTIONS } from '@/contracts/app_config';
import { internalRouteProvider } from '../quick-launch/providers/internal_route_provider';
vi.mock('@/core/database', () => ({ dbManager: { isInitialized: () => false } }));
it('opens the same built-in workspace from the page switcher and quick launch', async () => {
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', undefined);
  try {
    const item = APP_INTERNAL_FUNCTIONS.find((item) => item.id === 'ai-workbench');
    expect(item?.devOnly).not.toBe(true);
    expect(item?.route).toBe('/ai-workbench');
    for (const query of ['AI 工作台', '在线生图']) {
      const rows = await internalRouteProvider.search({ query, limit: 10 });
      expect(
        rows.some((row) => row.action.type === 'open-route' && row.action.route === item?.route)
      ).toBe(true);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
