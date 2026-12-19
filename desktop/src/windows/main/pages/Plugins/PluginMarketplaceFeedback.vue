<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import type {
  MarketplaceFeedback,
  MarketplaceSelection,
  MarketplaceReceipt,
} from '@/contracts/plugin_marketplace_management';
import UiTabs from '../../components/ui/UiTabs.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
const props = defineProps<{
  selection: MarketplaceSelection;
  receipts: MarketplaceReceipt[];
  destination?: string;
}>();
const emit = defineEmits<{ changed: [] }>();
const kind = ref<MarketplaceFeedback['kind']>('rating');
const labels = { rating: '评分', feedback: '反馈', error: '异常报告' };
const tabs = Object.entries(labels).map(([key, label]) => ({ key, label }));
const ratings = [5, 4, 3, 2, 1].map((value) => ({
  value,
  label: '★'.repeat(value) + ' · ' + value + ' 分',
}));
const rating = ref<number | string>('');
const message = ref('');
const consent = ref(false);
const pending = ref(false);
const result = ref('');
const valid = computed(
  () =>
    message.value.length <= 2000 &&
    (kind.value === 'rating' ? !!rating.value : !!message.value.trim())
);
watch([kind, () => props.destination, () => props.selection.version], () => {
  message.value = '';
  rating.value = '';
  consent.value = false;
  result.value = '';
});
async function submit(remote: boolean) {
  if (!valid.value || pending.value || (remote && (!consent.value || !props.destination))) return;
  pending.value = true;
  result.value = '';
  try {
    const receipt = await window.pluginHostApi!.submitMarketplaceFeedback({
      ...props.selection,
      kind: kind.value,
      message: message.value,
      rating: kind.value === 'rating' ? Number(rating.value) : undefined,
      destination: remote ? props.destination : undefined,
    });
    result.value = receipt.receiptId ? '已收到回执 ' + receipt.receiptId : '已保存到本机。';
    consent.value = false;
    message.value = '';
    rating.value = '';
    emit('changed');
  } catch {
    result.value = remote ? '未收到服务端回执，请先核实提交状态。' : '本地保存失败。';
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section class="market-feedback">
    <UiTabs
      size="sm"
      variant="segmented"
      :items="tabs"
      aria-label="评价与反馈"
      :model-value="kind"
      @update:model-value="kind = $event as MarketplaceFeedback['kind']"
    />
    <UiSelect
      v-if="kind === 'rating'"
      v-model="rating"
      :options="ratings"
      aria-label="个人评分"
      placeholder="选择评分"
    />
    <UiTextarea
      v-model="message"
      :disabled="pending"
      :aria-label="labels[kind]"
      :placeholder="
        kind === 'error'
          ? '请描述复现步骤和异常现象，勿填写敏感信息。'
          : kind === 'rating'
            ? '补充评价（选填）'
            : '请描述你的使用体验或建议。'
      "
    />
    <small>{{ message.length }} / 2000 · 不附带日志、文件或设备信息。</small>
    <UiCheckbox v-if="destination" v-model="consent" :disabled="pending"
      >同意将市场 ID、插件 ID、版本与本次{{ labels[kind] }}发送到 {{ destination }}/{{
        kind
      }}</UiCheckbox
    >
    <small v-else>未配置反馈服务，仅支持本地记录。</small>
    <div class="market-feedback__actions">
      <UiButton size="sm" :disabled="pending || !valid" @click="submit(false)">保存到本机</UiButton>
      <UiButton
        v-if="destination"
        variant="primary"
        size="sm"
        :disabled="pending || !valid || !consent"
        @click="submit(true)"
        >发送{{ labels[kind] }}</UiButton
      >
    </div>
    <small v-if="result" role="status">{{ result }}</small>
    <article v-for="entry in receipts" :key="entry.at">
      <strong
        >{{ labels[entry.kind] }} · v{{ entry.version }}
        {{ entry.rating ? entry.rating + ' 分' : '' }}</strong
      >
      <small
        >{{ new Date(entry.at).toLocaleString() }} ·
        {{ entry.destination ? entry.destination + ' · ' + entry.receiptId : '仅本机' }}</small
      >
      <span>{{ entry.message }}</span>
    </article>
  </section>
</template>
<style scoped>
.market-feedback,
article {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  overflow-wrap: anywhere;
}
.market-feedback {
  padding: 14px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel-muted);
}
.market-feedback__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
small {
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.55;
}
article {
  padding: 10px 12px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel);
  gap: 4px;
}
</style>
