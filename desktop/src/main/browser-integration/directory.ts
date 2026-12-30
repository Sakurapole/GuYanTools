import type { BrowserDirectory } from '@guyantools/plugin-sdk';
import type { InstalledPluginRecord } from '../../contracts/plugin_host';
import { PluginContributionAssembler } from '../plugin-host/contribution_assembler';

export class BrowserDirectoryService {
  private version = 0;
  constructor(private readonly assembler = new PluginContributionAssembler()) {}
  getDirectory(records: InstalledPluginRecord[]): BrowserDirectory {
    return { version: ++this.version, actions: this.assembler.listBrowser(records) };
  }
}
