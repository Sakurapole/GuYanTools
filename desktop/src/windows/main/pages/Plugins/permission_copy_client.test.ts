import { describe, expect, it } from 'vitest';
import { getRemoteInstallPermissions, getDefaultApprovedSuggestions, getPermissionTier } from './permission_copy_client';

describe('remote plugin installation', () => {
  it('keeps native execution and background residency opt-in for both sources', () => {
    const declared = [
      'ui.contribute',
      'native.execute',
      'process.execute',
      'autohotkey.execute',
      'background.resident',
      'media.playback',
    ] as const;
    expect(getRemoteInstallPermissions(declared)).toEqual(['ui.contribute']);
    expect(getDefaultApprovedSuggestions(declared)).toEqual(['ui.contribute']);
  });
  it('leaves system sampling unchecked even for an approved UI contribution', () => {
    const grants = ['ui.contribute', 'system.metrics.read'] as const;
    expect(getPermissionTier('system.metrics.read')).toBe('elevated');
    expect(getDefaultApprovedSuggestions(grants)).toEqual(['ui.contribute']);
    expect(getRemoteInstallPermissions(grants)).toEqual(['ui.contribute']);
  });
  it('never preselects main-window access on local installation',()=>{
    expect(getPermissionTier('ui.main-window')).toBe('elevated');
    expect(getDefaultApprovedSuggestions(['ui.contribute','ui.main-window'])).toEqual(['ui.contribute']);
  });
  it('selects declared sandbox permissions including elevated permissions', () => {
    expect(
      getRemoteInstallPermissions([
        'network.fetch',
        'network.unrestricted',
        'files.write',
        'process.execute',
        'ui.native-window',
        'ui.main-window',
      ])
    ).toEqual(['network.fetch', 'files.write']);
  });

  it('requires a separate checkbox for unrestricted network access on local installation', () => {
    expect(getPermissionTier('network.unrestricted')).toBe('elevated');
    expect(getDefaultApprovedSuggestions(['network.fetch', 'network.unrestricted'])).toEqual([
      'network.fetch',
    ]);
  });
});
