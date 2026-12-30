<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type {
  MarketplaceListing,
  MarketplaceOverview,
  MarketplaceRelease,
  MarketplacePolicy,
  MarketplaceInstallRequest,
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
  install: [
    release: MarketplaceRelease,
    confirmDowngrade: boolean,
    switchFrom?: MarketplaceInstallRequest['switchFrom'],
  ];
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
const sourceSwitch = computed<MarketplaceInstallRequest['switchFrom']>(() => {
  const current = props.installed;
  const type = current?.installSource.type;
  if (
    !current ||
    (type !== 'local' && type !== 'zip') ||
    !release.value.packageUrl ||
    current.manifest.runtime !== release.value.runtime ||
    current.manifest.trustLevel !== release.value.trustLevel
  )
    return undefined;
  return { type, version: current.manifest.version, updatedAt: current.updatedAt };
});
const switchConsent = ref(false);
const sourceConflict = computed(
  () =>
    !sourceSwitch.value &&
    props.installed &&
    (props.installed.installSource.type !== 'marketplace' ||
      props.installed.installSource.marketplaceId !== props.market.marketplaceId ||
      (props.installed.installSource.url &&
        props.installed.installSource.url !== release.value.repository))
);
const downgrade = computed(() => release.value.downgrade === true);
const consent = ref(false);
function requestInstall() {
  if (sourceSwitch.value) {
    if (switchConsent.value)
      emit('install', release.value, downgrade.value && consent.value, sourceSwitch.value);
  } else emit('install', release.value, downgrade.value && consent.value);
}
const policy = ref<MarketplacePolicy>({ ...props.listing.policy });
const lock = ref(!!policy.value.locked);
const busy = ref(false);
const status = ref('');
const image = ref('');
const imageStatus = ref('');
let sequence = 0;
watch(
  [version, () => props.installed?.updatedAt, () => props.installed?.installSource.type],
  () => {
    image.value = '';
    imageStatus.value = '';
    consent.value = false;
    switchConsent.value = false;
    sequence++;
  }
);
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
    <section class="market-detail__card">
      <p class="market-detail__desc">{{ release.description || listing.pluginId }}</p>
      <div class="market-detail__meta-bar">
        <span>{{
          listing.publisher ? '目录声明的发布者 · ' + listing.publisher : '未提供发布者信息'
        }}</span>
        <strong class="market-detail__rating">{{
          listing.rating
            ? '★ ' + listing.rating.average + ' · ' + listing.rating.count + ' 条目录评分'
            : '暂无目录评分'
        }}</strong>
      </div>
      <small
        >{{ market.fromCache ? '离线缓存' : '目录同步于' }} ·
        {{ new Date(market.refreshedAt).toLocaleString() }}</small
      >
      <div class="market-detail__row market-detail__install-bar">
        <UiSelect v-model="version" :options="versions" size="sm" aria-label="安装版本" />
        <UiButton
          variant="primary"
          size="sm"
          :disabled="
            busy ||
            lockedOut ||
            !!sourceConflict ||
            (!!sourceSwitch && !switchConsent) ||
            market.signature === 'key-mismatch' ||
            release.compatibility === 'incompatible' ||
            (downgrade && !consent)
          "
          @click="requestInstall"
          >{{
            sourceSwitch
              ? '切换到市场版'
              : downgrade
                ? '降级'
                : installed
                  ? '安装此版本'
                  : '安装插件'
          }}</UiButton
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
      <p v-if="sourceConflict" class="market-detail__alert" role="alert">
        当前安装来源或运行环境与此版本不同，已阻止替换。
      </p>
      <template v-if="sourceSwitch">
        <small>保留原文件和插件数据。市场版将接管此 ID 的更新，需重新确认权限并启用。</small>
        <UiCheckbox v-model="switchConsent">
          将{{ sourceSwitch.type === 'local' ? '本地目录' : 'ZIP' }}版 v{{
            sourceSwitch.version
          }}
          切换为市场版 v{{ release.version }}
        </UiCheckbox>
      </template>
      <p v-if="lockedOut" class="market-detail__alert" role="alert">
        当前锁定 v{{ listing.policy.locked?.version }}，更换版本前请先解除锁定。
      </p>
      <UiCheckbox v-if="downgrade" v-model="consent"
        >确认降级至 v{{ release.version }}，已备份插件数据</UiCheckbox
      >
      <div class="market-detail__facts">
        <div class="market-detail__fact">
          <span class="market-detail__fact-label">来源</span>
          <span class="market-detail__fact-value">{{
            release.packageUrl || release.repository
          }}</span>
        </div>
        <div v-if="release.packageSha256" class="market-detail__fact">
          <span class="market-detail__fact-label">SHA-256</span>
          <code class="market-detail__fact-value">{{ release.packageSha256 }}</code>
        </div>
        <div v-if="release.platforms?.length" class="market-detail__fact">
          <span class="market-detail__fact-label">适用平台</span>
          <span class="market-detail__fact-value">{{ release.platforms.join('、') }}</span>
        </div>
        <div class="market-detail__fact">
          <span class="market-detail__fact-label">权限</span>
          <span class="market-detail__fact-value">{{
            release.permissions?.join('、') || '无'
          }}</span>
        </div>
        <div class="market-detail__fact">
          <span class="market-detail__fact-label">能力</span>
          <span class="market-detail__fact-value">{{
            release.capabilities?.map((item) => item.id).join('、') || '无'
          }}</span>
        </div>
      </div>
    </section>

    <section class="market-detail__card">
      <div class="market-detail__row">
        <h3>版本说明</h3>
        <small v-if="release.publishedAt">{{
          new Date(release.publishedAt).toLocaleDateString()
        }}</small>
      </div>
      <p class="market-detail__changelog">{{ release.changelog || '此版本未提供更新日志。' }}</p>
      <div v-if="release.screenshots?.length" class="market-detail__row">
        <UiButton
          v-for="(url, index) in release.screenshots"
          :key="url + index"
          variant="secondary"
          size="sm"
          @click="loadScreenshot(index)"
          >加载截图 {{ index + 1 }}</UiButton
        >
      </div>
      <small v-else>此版本未提供截图。</small>
      <small v-if="imageStatus" role="status">{{ imageStatus }}</small>
      <img v-if="image" :src="image" :alt="release.name + ' 界面截图'" />
    </section>

    <section class="market-detail__card">
      <h3>更新策略</h3>
      <div class="market-detail__row">
        <UiSelect v-model="policy.channel" :options="channels" size="sm" aria-label="更新渠道" />
        <UiSelect v-model="policy.strategy" :options="strategies" size="sm" aria-label="检查策略" />
      </div>
      <small v-if="policy.strategy === 'patch'"
        >仅对可信目录中的稳定版补丁自动更新，要求包摘要、兼容信息完整，权限与能力保持不变。</small
      >
      <UiCheckbox v-model="lock">锁定所选版本和提交，暂停更新与回滚</UiCheckbox>
      <small v-if="listing.policy.locked" class="market-detail__mono"
        >已锁定 v{{ listing.policy.locked.version }} ·
        {{ listing.policy.locked.resolvedCommit }}</small
      >
      <div class="market-detail__row">
        <UiButton variant="secondary" size="sm" :disabled="busy" @click="savePolicy"
          >保存更新策略</UiButton
        >
        <small v-if="status" role="status">{{ status }}</small>
      </div>
    </section>

    <section class="market-detail__card">
      <div class="market-detail__row">
        <h3>来源与签名</h3>
        <span class="market-detail__trust-pill" :data-signature="market.signature">{{
          trust[market.signature]
        }}</span>
      </div>
      <dl class="market-detail__kv">
        <div>
          <dt>目录</dt>
          <dd>{{ market.source }} · {{ market.ref }}</dd>
        </div>
        <div>
          <dt>目录 SHA-256</dt>
          <dd>{{ market.catalogSha256 }}</dd>
        </div>
        <div>
          <dt>代码仓库</dt>
          <dd>{{ release.repository }}</dd>
        </div>
        <div>
          <dt>提交</dt>
          <dd>{{ release.resolvedCommit }}</dd>
        </div>
        <div v-if="release.packageSha256">
          <dt>目录声明的包 SHA-256</dt>
          <dd>{{ release.packageSha256 }}</dd>
        </div>
      </dl>
      <small>目录签名只验证目录来源。发布者名称和评分由该目录提供。</small>
      <UiDisclosure title="配置目录信任和反馈服务">
        <PluginMarketplaceSource :market="market" @changed="emit('changed')" />
      </UiDisclosure>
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
  gap: 14px;
  overflow-wrap: anywhere;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
  line-height: 1.55;
}

.market-detail__card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel-muted);
}

.market-detail__desc {
  color: var(--ui-text-primary);
}

.market-detail__meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-secondary);
}

.market-detail__rating {
  color: var(--ui-state-warning);
  font-weight: 650;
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

.market-detail__facts {
  display: grid;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border-subtle);
}

.market-detail__fact {
  display: flex;
  gap: 8px;
  font-size: var(--ui-font-size-xs);
}

.market-detail__fact-label {
  flex: 0 0 60px;
  color: var(--ui-text-muted);
  font-weight: 600;
}

.market-detail__fact-value {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--ui-text-secondary);
  font-family: var(--ui-font-mono, Consolas, monospace);
}

.market-detail__changelog {
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-xs);
}

.market-detail__trust-pill {
  padding: 2px 8px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-full);
  background: var(--ui-surface-panel);
  color: var(--ui-text-secondary);
  font-size: 0.72rem;
  font-weight: 600;
}

.market-detail__trust-pill[data-signature='trusted'] {
  border-color: color-mix(in srgb, var(--ui-state-success) 36%, transparent);
  background: color-mix(in srgb, var(--ui-state-success) 12%, transparent);
  color: var(--ui-state-success);
}

.market-detail__trust-pill[data-signature='signed'],
.market-detail__trust-pill[data-signature='unsigned'] {
  border-color: color-mix(in srgb, var(--ui-state-warning) 36%, transparent);
  background: color-mix(in srgb, var(--ui-state-warning) 12%, transparent);
  color: var(--ui-state-warning);
}

.market-detail__trust-pill[data-signature='key-mismatch'] {
  border-color: color-mix(in srgb, var(--ui-state-error) 36%, transparent);
  background: color-mix(in srgb, var(--ui-state-error) 12%, transparent);
  color: var(--ui-state-error);
}

.market-detail__kv {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 10px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel);
}

.market-detail__kv > div {
  display: grid;
  gap: 2px;
}

.market-detail__kv dt {
  color: var(--ui-text-muted);
  font-size: 0.72rem;
}

.market-detail__kv dd {
  margin: 0;
  color: var(--ui-text-secondary);
  font-family: var(--ui-font-mono, Consolas, monospace);
  font-size: 0.72rem;
}

.market-detail__mono {
  font-family: var(--ui-font-mono, Consolas, monospace);
}

.market-detail__alert {
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--ui-state-error) 36%, transparent);
  border-radius: var(--ui-radius-xs);
  background: color-mix(in srgb, var(--ui-state-error) 12%, transparent);
  color: var(--ui-state-error);
  font-size: var(--ui-font-size-xs);
}

h3,
p {
  margin: 0;
  white-space: pre-line;
}

h3 {
  font-size: var(--ui-font-size-sm);
  font-weight: 700;
}

small {
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
}

img {
  max-width: 100%;
  max-height: 360px;
  object-fit: contain;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel);
}
</style>
