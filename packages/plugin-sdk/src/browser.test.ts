import { describe, expect, it } from 'vitest';
import { browserContributionPermissions } from './browser';

describe('browserContributionPermissions', () => {
  it('requires takeover permission in addition to download metadata', () => {
    expect(
      browserContributionPermissions({
        id: 'download',
        trigger: 'downloads.created',
        mode: 'takeover',
        commandId: 'plugin.download',
        fields: ['downloadUrl'],
      })
    ).toEqual(['browser.downloads.read', 'browser.downloads.takeover']);
  });

  it('does not add takeover permission to ordinary actions', () => {
    expect(
      browserContributionPermissions({
        id: 'link',
        trigger: 'contextMenu.link',
        mode: 'action',
        commandId: 'plugin.link',
        fields: ['linkUrl'],
      })
    ).toEqual(['browser.link.read']);
  });
});
