<script lang="ts" setup>
import { computed } from 'vue';
import type { AppSettingsTabId } from '@/contracts/app_config';
import { humanizeAccelerator } from '@/shared/shortcuts';
import { useAppConfigStore } from '../../stores/app_config_store';
import { settingsCategories } from './settingsCardLayout';
import SettingsIcon from './SettingsIcon.vue';

const props = defineProps<{ tab: AppSettingsTabId }>();
const config = useAppConfigStore();
const category = computed(() => settingsCategories[props.tab]);
const appearance = computed(() => config.config.appearance);
const terminal = computed(() => config.config.features.terminal);
const renderer = computed(
  () => ({ auto: '自动', standard: '标准', webgl: 'WebGL' })[terminal.value.rendererMode]
);
const shortcuts = computed(() => {
  const { system } = config.config.shortcuts;
  const mac = /Mac|iPhone|iPad/i.test(navigator.platform);
  return [
    ['快速启动', system.toggleQuickLaunch],
    ['显示或隐藏主窗口', system.toggleAppVisibility],
    ['速记窗口', system.toggleQuickNote],
    ['多设备剪贴板', system.toggleMultiDeviceClipboard],
    ['区域截图', system.captureScreenshotRegion],
    ['独立终端', system.openDetachedTerminal],
  ].map(([title, value]) => ({ title, keys: humanizeAccelerator(value, mac).split('+') }));
});
const summary = computed(() => {
  const { features, plugins } = config.config;
  switch (props.tab) {
    case 'web-security':
      return `${config.config.web.chromeExtensions.length} 个扩展 · ${config.config.web.scripts.length} 条脚本`;
    case 'plugins':
      return plugins.unloadAfterMinutes
        ? `闲置 ${plugins.unloadAfterMinutes} 分钟后卸载`
        : '不自动卸载';
    case 'multi-device-clipboard':
      return features.multiDeviceClipboard.enabled
        ? `保留 ${features.multiDeviceClipboard.historyLimit} 条记录`
        : '同步已关闭';
    case 'sync-center':
      return 'WebDAV / 自建后端';
    case 'knowledge':
      return features.knowledge.indexingEnabled ? '自动索引已开启' : '自动索引已关闭';
    case 'quick-launch':
      return features.quickLaunch.enabled
        ? `已启用 ${features.quickLaunch.enabledProviders.length} 个搜索源`
        : '快速启动已关闭';
    default:
      return '';
  }
});
</script>

<template>
  <span class="preview" :class="`preview--${tab}`">
    <span class="preview__heading">
      <SettingsIcon class="preview__icon" :name="tab" />
      <strong>{{ category.label }}</strong>
      <SettingsIcon class="preview__expand" name="expand" />
    </span>
    <span class="preview__description">{{ category.description }}</span>
    <span v-if="tab === 'general'" class="preview__sample appearance">
      <span class="appearance__type">Aa</span>
      <span>
        <b>{{ appearance.theme === 'dark' ? '深色' : '浅色' }}主题</b>
        <span
          >{{ appearance.language === 'zh' ? '简体中文' : 'English' }} ·
          {{ appearance.baseFontSize }} px</span
        >
      </span>
    </span>
    <svg
      v-else-if="tab === 'file-transfer'"
      class="preview__sample folders"
      viewBox="0 0 302 90"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <g id="settings-folder">
          <path
            d="M1 12Q1 5 8 5H31L41 15H76Q83 15 83 22V62Q83 69 76 69H8Q1 69 1 62Z"
            fill="currentColor"
            opacity=".58"
          />
          <rect x="10" y="20" width="65" height="34" rx="4" fill="var(--ui-surface-panel)" />
          <path
            d="M1 62 7 34Q8 28 14 28H84Q91 28 89 35L83 63Q82 69 75 69H8Q0 69 1 62Z"
            fill="currentColor"
          />
        </g>
      </defs>
      <use href="#settings-folder" x="10" y="6" />
      <use href="#settings-folder" x="201" y="6" class="folders__remote" />
      <path
        d="M119 35H182L174 27M182 54H119L127 62"
        stroke="currentColor"
        stroke-width="3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
    <span v-else-if="tab === 'shortcuts'" class="preview__sample hotkeys">
      <span v-for="entry in shortcuts" :key="entry.title" class="hotkeys__row">
        {{ entry.title }}
        <span v-if="entry.keys[0]" class="hotkeys__keys">
          <kbd v-for="key in entry.keys" :key="key">{{ key }}</kbd>
        </span>
        <span v-else>未设置</span>
      </span>
    </span>
    <span v-else-if="tab === 'terminal'" class="preview__sample console">
      <span class="console__bar"><i /><i /><i /></span>
      <span
        ><b>❯</b> 渲染模式 <em>{{ renderer }}</em></span
      >
      <span
        ><b>❯</b> SSH 重连 <em>{{ terminal.sshReconnectMaxAttempts }} 次</em></span
      >
      <span class="console__sixel"
        ><b>❯</b> Sixel 图像 <em>{{ terminal.enableSixel ? '开启' : '关闭' }}</em></span
      >
    </span>
    <span v-else-if="summary" class="preview__sample summary">{{ summary }}</span>
  </span>
</template>

<style lang="scss" scoped>
.preview {
  --accent: var(--gt-color-primary);
  display: flex;
  flex-direction: column;
  align-items: stretch;
  height: 100%;
  box-sizing: border-box;
  padding: 20px 22px;
  gap: 10px;
  text-align: left;
  background: var(--ui-surface-panel);
}

.preview--file-transfer,
.preview--multi-device-clipboard {
  --accent: var(--ui-success-color);
}

.preview--plugins,
.preview--quick-launch {
  --accent: var(--ui-warning-color);
}

.preview__heading {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: var(--ui-font-size-xl);
  line-height: 1.35;
}

.preview__icon {
  flex-shrink: 0;
  color: var(--accent);
  width: 24px;
  height: 24px;
}

.preview__expand {
  flex-shrink: 0;
  margin-left: auto;
  color: var(--ui-text-muted);
  width: 17px;
  height: 17px;
}

.preview__description {
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-sm);
  line-height: 1.45;
}

.preview__sample {
  margin-top: auto;
  min-height: 0;
  font-size: var(--ui-font-size-sm);
}

.appearance {
  display: flex;
  align-items: center;
  gap: 18px;
  border-radius: 0;
  background: color-mix(in srgb, var(--primary-color) 14%, var(--ui-surface-panel));
  padding: 12px 18px;
}

.appearance__type {
  font-size: var(--ui-font-size-display-md);
  font-weight: 600;
  letter-spacing: -0.05em;
}

.appearance b {
  display: block;
  font-size: var(--ui-font-size-md);
}

.folders {
  width: 100%;
  height: 52%;
  color: var(--gt-color-primary);
}

.folders__remote {
  color: var(--accent);
}

.console {
  display: grid;
  align-content: center;
  row-gap: 7px;
  border-radius: 0;
  padding: 14px 18px;
  color: var(--ui-text-inverse);
  background: color-mix(in srgb, var(--theme-action-text) 86%, black);
  font-family: var(--app-code-font-family, var(--ui-font-mono));

  b {
    color: var(--primary-color);
    margin-right: 8px;
  }

  em {
    font-style: normal;
    margin-left: 8px;
    color: var(--primary-color);
  }
}

.console__bar {
  display: flex;
  gap: 5px;
  margin-bottom: 6px;

  i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
    opacity: 0.45;
  }
}

.console__sixel {
  display: none;
}

.hotkeys {
  display: grid;
  flex: 1;
  overflow: hidden;
}

.hotkeys__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  align-content: center;
  justify-content: space-between;
  gap: 5px;
  padding-block: 5px;
  border-top: 1px solid var(--ui-border-subtle);
}

.hotkeys__keys {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

kbd {
  padding: 2px 6px;
  border: 1px solid var(--ui-border-subtle);
  border-bottom-width: 2px;
  border-radius: var(--ui-radius-xs);
  background: var(--ui-surface-panel-muted);
  font-family: inherit;
  font-size: var(--ui-font-size-xs);
  font-weight: 550;
}

.summary {
  color: var(--ui-text-secondary);
  padding-top: 9px;
  border-top: 1px solid var(--ui-border-subtle);
}

@container (width < 17.5rem) or (height < 10.5rem) {
  .preview {
    padding: 16px;
    gap: 7px;
  }

  .preview__heading {
    font-size: var(--ui-font-size-lg);
    gap: 7px;
  }
}

@container (height < 28rem) or (width < 13rem) {
  .hotkeys__row:nth-child(n + 4) {
    display: none;
  }
}

@container (height < 16rem) {
  .hotkeys__row:nth-child(n + 2),
  .console__bar {
    display: none;
  }
}

@container (height < 11rem) or (height < 158px) {
  .appearance,
  .folders,
  .hotkeys,
  .console {
    display: none;
  }
}

@container (height < 8.5rem) or (height < 134px) {
  .preview {
    justify-content: center;
  }

  .summary {
    display: none;
  }
}

@container (height >= 17rem) and (width >= 17rem) {
  .console__sixel {
    display: block;
  }
}

@container (height > 23rem) {
  .preview__sample:not(.hotkeys) {
    margin-block: auto;
  }

  .preview:not(.preview--shortcuts) .preview__heading {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: start;
    row-gap: 24px;

    .preview__icon {
      width: 48px;
      height: 48px;
    }

    strong {
      grid-row: 2;
      grid-column: 1 / -1;
    }
  }

  .console,
  .appearance {
    padding-block: 26px;
  }
}

// User-sized cards can be short and narrow even at the largest application font.
@container (width < 16rem) {
  .preview {
    padding: 12px;
    gap: 6px;
  }

  .preview__heading {
    font-size: var(--ui-font-size-md);
    gap: 6px;
  }

  .preview__expand {
    display: none;
  }

  .appearance,
  .console {
    gap: 6px;
    padding: 8px;
  }
}

@container (width < 13rem) and (height < 19rem) {
  .preview__sample {
    display: none;
  }
}

@container (height < 7rem), (height < 116px) and (width < 16rem) {
  .preview__description {
    display: none;
  }
}
</style>
