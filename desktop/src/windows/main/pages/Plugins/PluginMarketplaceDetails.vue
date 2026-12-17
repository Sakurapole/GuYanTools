<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type {
  MarketplaceListing,
  MarketplaceOverview,
  MarketplaceRelease,
  MarketplacePolicy,
} from '@/contracts/plugin_marketplace_management';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import UiDisclosure from '../../components/ui/UiDisclosure.vue';
import PluginMarketplaceFeedback from './PluginMarketplaceFeedback.vue';
import PluginMarketplaceSource from './PluginMarketplaceSource.vue';
const props = defineProps<{
  market: MarketplaceOverview;
  listing: MarketplaceListing;
  installed?: InstalledPluginRecord;
}>();
const emit = defineEmits<{
  changed: [];
  install: [release: MarketplaceRelease, confirmDowngrade: boolean];
}>();
const channels = [
  { value: 'stable', label: '稳定版' },
  { value: 'beta', label: '测试版' },
  { value: 'nightly', label: '每日构建' },
];
const strategies = [
  { value: 'manual', label: '手动检查' },
  { value: 'startup', label: '启动时检查' },
  { value: 'patch', label: '启动时自动安装可信补丁' },
];
const trust = {
  unsigned: '目录未签名',
  signed: '签名有效，公钥未受信任',
  trusted: '签名匹配受信任的目录公钥',
  'key-mismatch': '公钥与信任配置不符，已阻止安装',
};
const compatibility = {
  compatible: '符合目录兼容要求',
  unknown: '兼容信息不完整，安装时检查',
  incompatible: '与当前平台不兼容',
};
const version = ref(props.listing.recommended ?? props.listing.releases[0].version);
const versions = computed(() =>
  props.listing.releases.map((item) => ({
    value: item.version,
    label: 'v' + item.version + ' · ' + channels.find((c) => c.value === item.channel)?.label,
  }))
);
const release = computed(
  () =>
    props.listing.releases.find((item) => item.version === version.value) ??
    props.listing.releases[0]
);
const selection = computed(() => ({
  marketplaceId: props.market.marketplaceId,
  pluginId: props.listing.pluginId,
  catalogSha256: props.market.catalogSha256,
  version: release.value.version,
  resolvedCommit: release.value.resolvedCommit,
}));
const lockedOut = computed(
  () =>
    !!props.listing.policy.locked &&
    (props.listing.policy.locked.version !== release.value.version ||
      props.listing.policy.locked.resolvedCommit !== release.value.resolvedCommit)
);
const sourceConflict = computed(
  () =>
    props.installed &&
    (props.installed.installSource.marketplaceId !== props.market.marketplaceId ||
      (props.installed.installSource.url &&
        props.installed.installSource.url !== release.value.repository))
);
const downgrade = computed(() => release.value.downgrade === true);
const consent = ref(false);
const policy = ref<MarketplacePolicy>({ ...props.listing.policy });
const lock = ref(!!policy.value.locked);
const busy = ref(false);
const status = ref('');
const image = ref('');
const imageStatus = ref('');
let sequence = 0;
watch(version, () => {
  image.value = '';
  imageStatus.value = '';
  consent.value = false;
  sequence++;
});
async function loadScreenshot(index: number) {
  const current = ++sequence;
  image.value = '';
  imageStatus.value = '正在读取截图…';
  try {
    const data = await window.pluginHostApi!.getMarketplaceScreenshot({
      ...selection.value,
      index,
    });
    if (current === sequence) {
      image.value = data;
      imageStatus.value = '';
    }
  } catch {
    if (current === sequence) imageStatus.value = '截图不可用，请稍后重试。';
  }
}
async function savePolicy() {
  if (busy.value) return;
  busy.value = true;
  status.value = '';
  try {
    await window.pluginHostApi!.setMarketplacePolicy({
      marketplaceId: props.market.marketplaceId,
      pluginId: props.listing.pluginId,
      catalogSha256: props.market.catalogSha256,
      policy: {
        channel: policy.value.channel,
        strategy: policy.value.strategy,
        locked: lock.value
          ? { version: release.value.version, resolvedCommit: release.value.resolvedCommit }
          : undefined,
      },
    });
    status.value = '更新策略已保存。';
    emit('changed');
  } catch {
    status.value = '无法保存策略，请重新检查目录。';
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="market-detail">
    <section>
      <p>{{ release.description || listing.pluginId }}</p>
      <div class="market-detail__row">
        <span>{{
          listing.publisher ? '目录声明的发布者 · ' + listing.publisher : '未提供发布者信息'
        }}</span><strong>{{
          listing.rating
            ? '★ ' + listing.rating.average + ' · ' + listing.rating.count + ' 条目录评分'
            : '暂无目录评分'
        }}</strong>
      </div>
      <small
        >{{ market.fromCache ? '离线缓存' : '目录同步于' }} ·
        {{ new Date(market.refreshedAt).toLocaleString() }}</small
      >
      <div class="market-detail__row">
        <UiSelect v-model="version" :options="versions" aria-label="安装版本" />
        <UiButton
          variant="primary"
          :disabled="
            busy ||
            lockedOut ||
            !!sourceConflict ||
            market.signature === 'key-mismatch' ||
            release.compatibility === 'incompatible' ||
            (downgrade && !consent)
          "
          @click="emit('install', release, downgrade && consent)"
          >{{ downgrade ? '降级' : installed ? '安装此版本' : '安装插件' }}</UiButton
        >
      </div>
      <small
        >{{ compatibility[release.compatibility] }} · 平台
        {{ release.hostVersionRange || '未声明' }} · API
        {{ release.pluginApiVersion || '未声明' }}</small
      >
      <small v-if="installed"
        >已安装 v{{ installed.manifest.version }} ·
        {{ installed.signatureVerified ? '已验证本地包签名' : '本地包签名未验证' }}</small
      >
      <p v-if="sourceConflict" role="alert">已安装的同名插件来自其他来源。</p>
      <p v-if="lockedOut" role="alert">
        当前锁定 v{{ listing.policy.locked?.version }}，更换版本前请先解除锁定。
      </p>
      <UiCheckbox v-if="downgrade" v-model="consent"
        >确认降级至 v{{ release.version }}，已备份插件数据</UiCheckbox
      >
      <p>权限 · {{ release.permissions?.join('、') || '无' }}</p>
      <p>能力 · {{ release.capabilities?.map((item) => item.id).join('、') || '无' }}</p>
    </section>
    <section>
      <h3>版本说明</h3>
      <small v-if="release.publishedAt">{{
        new Date(release.publishedAt).toLocaleDateString()
      }}</small>
      <p>{{ release.changelog || '此版本未提供更新日志。' }}</p>
      <div v-if="release.screenshots?.length" class="market-detail__row">
        <UiButton
          v-for="(url, index) in release.screenshots"
          :key="url + index"
          size="sm"
          @click="loadScreenshot(index)"
          >加载截图 {{ index + 1 }}</UiButton
        >
      </div>
      <small v-else>此版本未提供截图。</small>
      <small v-if="imageStatus" role="status">{{ imageStatus }}</small>
      <img v-if="image" :src="image" :alt="release.name + ' 界面截图'" />
    </section>
    <section>
      <h3>更新策略</h3>
      <div class="market-detail__row">
        <UiSelect v-model="policy.channel" :options="channels" aria-label="更新渠道" />
        <UiSelect v-model="policy.strategy" :options="strategies" aria-label="检查策略" />
      </div>
      <small v-if="policy.strategy === 'patch'"
        >仅对可信目录中的稳定版补丁自动更新，要求包摘要、兼容信息完整，权限与能力保持不变。</small
      >
      <UiCheckbox v-model="lock">锁定所选版本和提交，暂停更新与回滚</UiCheckbox>
      <small v-if="listing.policy.locked"
        >已锁定 v{{ listing.policy.locked.version }} ·
        {{ listing.policy.locked.resolvedCommit }}</small
      >
      <UiButton size="sm" :disabled="busy" @click="savePolicy">保存更新策略</UiButton>
      <small v-if="status" role="status">{{ status }}</small>
    </section>
    <section>
      <h3>来源与签名</h3>
      <strong>{{ trust[market.signature] }}</strong>
      <small>目录 · {{ market.source }} · {{ market.ref }}</small>
      <small>目录 SHA-256 · {{ market.catalogSha256 }}</small>
      <small>代码仓库 · {{ release.repository }}</small>
      <small>提交 · {{ release.resolvedCommit }}</small>
      <small v-if="release.packageSha256">目录声明的包 SHA-256 · {{ release.packageSha256 }}</small>
      <small>目录签名只验证目录来源。发布者名称和评分由该目录提供。</small>
      <UiDisclosure title="配置目录信任和反馈服务"
        ><PluginMarketplaceSource :market="market" @changed="emit('changed')"
      /></UiDisclosure>
    </section>
    <PluginMarketplaceFeedback
      :selection="selection"
      :receipts="listing.receipts"
      :destination="market.options.serviceUrl"
      @changed="emit('changed')"
    />
  </div>
</template>
<style scoped lang="scss">
.market-detail {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
  overflow-wrap: anywhere;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
  line-height: 1.55;
}
.market-detail > section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.market-detail > section + section {
  padding-top: 16px;
  border-top: 1px solid var(--ui-border-subtle);
}
.market-detail__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.market-detail__row gt-select {
  flex: 1 1 130px;
  min-width: 0;
}
h3,
p {
  margin: 0;
  white-space: pre-line;
}
h3 {
  font-size: var(--ui-font-size-md);
}
small {
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
}
[role='alert'] {
  color: var(--ui-state-error);
}
img {
  max-width: 100%;
  max-height: 360px;
  object-fit: contain;
  border-radius: var(--ui-radius-sm);
}
</style>
