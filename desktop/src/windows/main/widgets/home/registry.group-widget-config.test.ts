import { describe, expect, it } from 'vitest';
import { normalizeWidgetConfig } from './registry';

describe('home grouped connection widget config', () => {
  it('migrates the legacy SSH folder selection to a tab list', () => {
    expect(normalizeWidgetConfig('terminal_profile_group', { folderId: 'ssh-prod' })).toEqual({
      folderIds: ['ssh-prod'],
    });
  });

  it('migrates the legacy FTP ungrouped selection to a tab list', () => {
    expect(normalizeWidgetConfig('ftp_profile_group', { folderId: '' })).toEqual({
      folderIds: [''],
    });
  });

  it('deduplicates selected folder IDs while preserving tab order', () => {
    expect(
      normalizeWidgetConfig('terminal_profile_group', {
        folderIds: ['ssh-prod', '', 'ssh-prod', 'ssh-dev'],
      })
    ).toEqual({ folderIds: ['ssh-prod', '', 'ssh-dev'] });
  });
});
