<script lang="ts" setup>
import { computed } from 'vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import type { TerminalProfile } from '@/contracts/terminal';
import TerminalProfileIcon from './TerminalProfileIcon.vue';
import { CARD_EDGES, type CardEdge } from './terminal-card-layout';

const props = defineProps<{
  cardKey: string;
  title: string;
  subtitle: string;
  ssh: boolean;
  session?: boolean;
  status?: string;
  localProfile?: TerminalProfile;
  color?: string;
  group?: string;
}>();

const emit = defineEmits<{
  open: [];
  close: [];
  menu: [event: MouseEvent];
  press: [key: string, event: PointerEvent, edge?: CardEdge];
  keydown: [key: string, event: KeyboardEvent];
  reveal: [key: string];
}>();

const statuses: Record<string, string> = {
  connected: '已连接',
  running: '运行中',
  connecting: '正在连接',
  disconnecting: '正在断开',
  disconnected: '已断开',
  terminating: '正在关闭',
  exited: '已退出',
  failed: '连接失败',
};
const pending = computed(() => props.status === 'connecting');
const label = computed(() => {
  if (pending.value) return '正在连接';
  if (props.session) return '展开终端';
  return props.ssh ? '连接 SSH' : '新建本地终端';
});
const kind = computed(() => (props.ssh ? 'SSH' : '本地'));
</script>

<template>
  <div class="terminal-cover" :class="{ 'terminal-cover--live': session }">
    <button
      type="button"
      class="terminal-cover__open"
      :data-card-open="cardKey"
      :aria-label="`${label}：${title}`"
      :aria-description="subtitle"
      :aria-disabled="pending"
      :title="`${label}：${title}\n${subtitle}`"
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowUp Alt+Shift+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
      @pointerdown.stop="emit('press', cardKey, $event)"
      @keydown="emit('keydown', cardKey, $event)"
      @focus="($event.target as HTMLElement).matches(':focus-visible') && emit('reveal', cardKey)"
      @contextmenu.prevent.stop="!session && emit('menu', $event)"
      @click="!pending && emit('open')"
    >
      <span v-if="session" class="terminal-cover__heading">
        <span
          class="terminal-cover__dot"
          :data-state="status"
          :title="statuses[status ?? ''] || status"
        />
        <strong>{{ title }}</strong>
        <span class="terminal-cover__path">{{ subtitle }}</span>
        <span class="terminal-cover__kind">{{ kind }}</span>
        <svg v-if="!pending" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14 4h6v6M4 14v6h6M20 4l-7 7M4 20l7-7" />
        </svg>
      </span>
      <span v-else class="terminal-cover__launcher">
        <span class="terminal-cover__meta">
          <TerminalProfileIcon
            v-if="localProfile"
            :profile-id="localProfile.id"
            :command="localProfile.command"
            :label="title"
            :icon="localProfile.icon"
            :size="26"
          />
          <svg
            v-else
            class="terminal-cover__server"
            :style="{ color }"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <rect x="3" y="3" width="18" height="7" rx="2" />
            <rect x="3" y="14" width="18" height="7" rx="2" />
            <path d="M7 6.5h.1M7 17.5h.1M15 6.5h2M15 17.5h2" />
          </svg>
          <span>{{ kind }}</span>
          <span v-if="localProfile?.isDefault" class="terminal-cover__default">默认</span>
          <span v-if="localProfile?.admin">管理员</span>
          <span v-if="group" class="terminal-cover__group">{{ group }}</span>
        </span>
        <strong>{{ title }}</strong>
        <span class="terminal-cover__subtitle">{{ pending ? '正在连接…' : subtitle }}</span>
      </span>
    </button>
    <UiIconButton
      v-if="!session || !pending"
      class="terminal-cover__action"
      size="sm"
      :title="session ? '关闭终端' : '配置操作'"
      :aria-label="`${session ? '关闭终端' : '配置操作'}：${title}`"
      @pointerdown.stop
      @focusin="emit('reveal', cardKey)"
      @click.stop="session ? emit('close') : emit('menu', $event)"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path v-if="session" d="m6 6 12 12M6 18 18 6" />
        <path v-else stroke-width="3.5" d="M5 12h.01M12 12h.01M19 12h.01" />
      </svg>
    </UiIconButton>
    <span
      v-for="edge in CARD_EDGES"
      :key="edge"
      class="terminal-cover__edge"
      :data-edge="edge"
      aria-hidden="true"
      @pointerdown.stop.prevent="emit('press', cardKey, $event, edge)"
      @click.stop.prevent
    />
  </div>
</template>

<style scoped lang="scss">
.terminal-cover {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  z-index: 1;
  container-type: size;
  touch-action: none;

  svg {
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
}

.terminal-cover__open {
  display: flex;
  align-items: flex-start;
  width: 100%;
  height: 100%;
  padding: 0;
  border: none;
  border-radius: inherit;
  background: transparent;
  font: inherit;
  text-align: left;
  color: var(--ui-text-primary);
  cursor: pointer;
  touch-action: none;

  &:focus-visible {
    outline: 2px solid var(--primary-color);
    outline-offset: -2px;
  }

  &[aria-disabled='true'] {
    cursor: progress;
  }
}

.terminal-cover__action {
  position: absolute;
  right: 8px;
  top: 8px;
  width: 26px;
  height: 26px;
  color: var(--ui-text-muted);
}

// Only the header and resize handles sit above the interactive xterm viewport.
.terminal-cover--live {
  pointer-events: none;

  .terminal-cover__open {
    height: var(--terminal-card-header);
    border-bottom-left-radius: 0;
    border-bottom-right-radius: 0;
    pointer-events: auto;
  }

  .terminal-cover__action {
    top: 5px;
    pointer-events: auto;
  }

  .terminal-cover__edge {
    pointer-events: auto;
  }
}

.terminal-cover__heading,
.terminal-cover__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-secondary);
}

.terminal-cover__heading,
.terminal-cover__launcher {
  border-radius: inherit;
}

.terminal-cover__heading {
  width: 100%;
  height: var(--terminal-card-header);
  box-sizing: border-box;
  padding: 0 40px 0 14px;
  gap: 10px;
  background: var(--ui-surface-panel);

  strong {
    flex-shrink: 0;
    max-width: 48%;
    font-size: var(--ui-font-size-sm);
    font-weight: 600;
    color: var(--ui-text-primary);
  }
}

.terminal-cover__kind {
  margin-left: auto;
  white-space: nowrap;
}

.terminal-cover__dot {
  flex: none;
  width: 7px;
  height: 7px;
  background: var(--ui-text-subtle);
  border-radius: 50%;

  &[data-state='running'],
  &[data-state='connected'] {
    background: var(--ui-success-color);
  }

  &[data-state='connecting'] {
    background: var(--ui-warning-color);
  }

  &[data-state='failed'] {
    background: var(--ui-danger-color);
  }
}

.terminal-cover__launcher {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  width: 100%;
  height: 100%;
  padding: clamp(10px, 12cqh, 22px) clamp(14px, 6cqw, 28px);
  gap: 3px;
  box-sizing: border-box;
  min-width: 0;
  background: var(--ui-surface-panel);

  strong {
    margin-top: auto;
    font-weight: 600;
    font-size: clamp(var(--ui-font-size-md), 7cqw, 20px);
    line-height: 1.3;
  }
}

.terminal-cover__meta {
  padding-right: 18px;
  white-space: nowrap;
}

.terminal-cover__server {
  color: var(--ui-text-secondary);
  width: 26px;
  height: 26px;
}

.terminal-cover__default {
  color: var(--ui-success-color);
}

.terminal-cover__subtitle,
.terminal-cover__path {
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-muted);
  font-family: var(--ui-font-family-mono);
}

.terminal-cover__subtitle,
.terminal-cover__path,
.terminal-cover__group,
.terminal-cover strong {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

@container (height < 108px) {
  .terminal-cover__launcher {
    padding-block: 8px;
    gap: 1px;
  }

  .terminal-cover__launcher strong {
    font-size: var(--ui-font-size-sm);
  }
}

.terminal-cover__edge {
  position: absolute;
  touch-action: none;

  &[data-edge='n'],
  &[data-edge='s'] {
    left: 12px;
    right: 12px;
    height: 7px;
    cursor: ns-resize;
  }

  &[data-edge='w'],
  &[data-edge='e'] {
    top: 12px;
    bottom: 12px;
    width: 7px;
    cursor: ew-resize;
  }

  &[data-edge='ne'],
  &[data-edge='sw'],
  &[data-edge='nw'],
  &[data-edge='se'] {
    // A quarter circle meets its diagonal about 0.293 radii from the corner.
    // Keep the grip and its hit target inside that arc on rounded sessions.
    --corner-inset: max(0px, calc(var(--ui-card-board-radius) * 0.3 - 2px));
    width: 12px;
    height: 12px;
    cursor: nwse-resize;
  }

  &[data-edge='ne'],
  &[data-edge='sw'] {
    cursor: nesw-resize;
  }
  &[data-edge^='n'] {
    top: var(--corner-inset, 0px);
  }
  &[data-edge^='s'] {
    bottom: var(--corner-inset, 0px);
  }
  &[data-edge$='e'] {
    right: var(--corner-inset, 0px);
  }
  &[data-edge$='w'] {
    left: var(--corner-inset, 0px);
  }

  &[data-edge='se']::after {
    content: '';
    position: absolute;
    right: 3px;
    bottom: 3px;
    width: 6px;
    height: 6px;
    border: solid var(--ui-text-muted);
    border-width: 0 2px 2px 0;
    opacity: 0;
  }
}

.terminal-cover:hover [data-edge='se']::after {
  opacity: 0.85;
}
</style>
