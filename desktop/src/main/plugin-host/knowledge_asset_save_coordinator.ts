export class KnowledgeAssetSaveCoordinator {
  private readonly tails = new Map<string, Promise<void>>();

  async run<T>(assetId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(assetId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const current = previous.then(() => gate);
    this.tails.set(assetId, current);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.tails.get(assetId) === current) this.tails.delete(assetId);
    }
  }
}

export const knowledgeAssetSaveCoordinator = new KnowledgeAssetSaveCoordinator();
