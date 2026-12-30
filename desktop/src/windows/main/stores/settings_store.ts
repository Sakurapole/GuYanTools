import { acceptHMRUpdate, defineStore } from 'pinia';
import { ref } from 'vue';
import type { AppSettingsTabId } from '@/contracts/app_config';

export type SettingsTabKey = AppSettingsTabId;

export const useSettingStore = defineStore('settings', () => {
  const activeSettingsTab = ref<SettingsTabKey>('general');
  const settingsCardOpen = ref(false);
  const settingsSearchQuery = ref('');
  const activePluginConfigId = ref<string>('');

  const setActiveSettingsTab = (value: SettingsTabKey) => {
    activeSettingsTab.value = value;
    // Entry points such as FTP can request the current tab again while Settings is cached.
    settingsSearchQuery.value = '';
    settingsCardOpen.value = true;
  };

  const setActivePluginConfigId = (value: string) => {
    activePluginConfigId.value = value;
  };

  return {
    activeSettingsTab,
    settingsCardOpen,
    settingsSearchQuery,
    activePluginConfigId,
    setActiveSettingsTab,
    setActivePluginConfigId,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useSettingStore, import.meta.hot));
}
