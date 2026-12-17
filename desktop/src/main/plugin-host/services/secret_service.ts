import { safeStorage } from 'electron';

type SecretStore = {
  setPluginSecret(pluginId: string, key: string, ciphertext: Buffer): Promise<void>;
  getPluginSecret(pluginId: string, key: string): Promise<Buffer | null>;
  deletePluginSecret(pluginId: string, key: string): Promise<void>;
};

export type SecretStorage = Pick<
  Electron.SafeStorage,
  'isAsyncEncryptionAvailable' | 'encryptStringAsync' | 'decryptStringAsync'
>;

export class SecretService {
  constructor(
    private readonly getStore: () => SecretStore,
    private readonly storage: SecretStorage = safeStorage
  ) {}

  async set(pluginId: string, key: string, value: string) {
    if (!/^[a-zA-Z0-9._-]+$/.test(key)) throw new Error('PLUGIN_SECRET_KEY_INVALID');
    if (!(await this.storage.isAsyncEncryptionAvailable())) {
      throw new Error('PLUGIN_SECRET_STORAGE_UNAVAILABLE');
    }
    await this.getStore().setPluginSecret(pluginId, key, await this.storage.encryptStringAsync(value));
  }

  async get(pluginId: string, key: string) {
    const value = await this.getStore().getPluginSecret(pluginId, key);
    return value ? (await this.storage.decryptStringAsync(value)).result : null;
  }

  async delete(pluginId: string, key: string) {
    await this.getStore().deletePluginSecret(pluginId, key);
  }
}
