<script setup lang="ts">
import { ref, watch } from 'vue';
import type { MarketplaceOverview } from '@/contracts/plugin_marketplace_management';
import UiInput from '../../components/ui/UiInput.vue';
import UiButton from '../../components/ui/UiButton.vue';
const props = defineProps<{ market: MarketplaceOverview }>();
const emit = defineEmits<{ changed: [] }>();
const service = ref('');
const fingerprint = ref('');
const busy = ref(false);
const status = ref('');
watch(
  () => props.market.options,
  (options) => {
    service.value = options.serviceUrl ?? '';
    fingerprint.value = options.trustedKeySha256 ?? '';
  },
  { immediate: true }
);
async function save() {
  if (busy.value) return;
  busy.value = true;
  try {
    await window.pluginHostApi!.configureMarketplaceSource({
      marketplaceId: props.market.marketplaceId,
      catalogSha256: props.market.catalogSha256,
      options: {
        serviceUrl: service.value.trim() || undefined,
        trustedKeySha256: fingerprint.value.trim() || undefined,
      },
    });
    status.value = '已保存此来源的配置。';
    emit('changed');
  } catch {
    status.value = '请检查 HTTPS 地址和目录公钥指纹，或重新检查更新。';
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="market-source">
    <span>反馈服务根地址（可选）</span>
    <UiInput
      v-model="service"
      aria-label="反馈服务根地址"
      placeholder="https://…  留空关闭远端提交"
    />
    <span>可信目录公钥 SHA-256（请通过独立渠道核实）</span>
    <UiInput v-model="fingerprint" aria-label="可信公钥指纹" placeholder="留空不信任任何签名者" />
    <small>当前指纹 {{ market.signerSha256 || '目录未签名' }}</small>
    <UiButton :disabled="busy" size="sm" @click="save">保存来源配置</UiButton>
    <small role="status">{{ status }}</small>
  </div>
</template>
<style scoped>
.market-source {
  display: grid;
  gap: 8px;
  min-width: 0;
  margin-top: 8px;
  padding: 12px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel);
  overflow-wrap: anywhere;
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-secondary);
}
small {
  color: var(--ui-text-muted);
  font-family: var(--ui-font-mono, Consolas, monospace);
}
</style>
