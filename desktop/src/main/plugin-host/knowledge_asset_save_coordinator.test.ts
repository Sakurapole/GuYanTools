import { describe, expect, it } from 'vitest';
import { KnowledgeAssetSaveCoordinator } from './knowledge_asset_save_coordinator';

describe('KnowledgeAssetSaveCoordinator', () => {
  it('serializes saves for one asset while allowing different assets to proceed', async () => {
    const coordinator = new KnowledgeAssetSaveCoordinator();
    let active = 0;
    let maximum = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = coordinator.run('asset-a', async () => {
      active++;
      maximum = Math.max(maximum, active);
      await firstGate;
      active--;
      return 'first';
    });
    const second = coordinator.run('asset-a', async () => {
      active++;
      maximum = Math.max(maximum, active);
      active--;
      return 'second';
    });
    const other = coordinator.run('asset-b', async () => 'other');
    await expect(other).resolves.toBe('other');
    await Promise.resolve();
    expect(maximum).toBe(1);
    releaseFirst();
    await expect(first).resolves.toBe('first');
    await expect(second).resolves.toBe('second');
    expect(maximum).toBe(1);
  });
});
