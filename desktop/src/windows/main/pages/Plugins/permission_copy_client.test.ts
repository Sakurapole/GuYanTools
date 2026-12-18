import { describe, expect, it } from 'vitest';
import { getRemoteInstallPermissions } from './permission_copy_client';

describe('remote plugin installation', () => {
  it('selects declared sandbox permissions including elevated permissions', () => {
    expect(
      getRemoteInstallPermissions([
        'network.fetch',
        'files.write',
        'process.execute',
        'ui.native-window',
      ])
    ).toEqual(['network.fetch', 'files.write']);
  });
});
