<script lang="ts" setup>
import type { NativeCoreApi, RemoteComponentRef } from '@guyantools/plugin-sdk';
import { shallowRef } from 'vue';
import SignalPath from './SignalPath.vue';
import { useReceiver } from './useReceiver';

const props = defineProps<{ core: NativeCoreApi; allowed: boolean }>();
const { devices, active, busy, title, hint, feedback, run } = useReceiver(
  props.core,
  props.allowed
);
const scroll = shallowRef<RemoteComponentRef>();

function connect(deviceId: string) {
  // Bring the cancel/disconnect action into view even after selecting the last row.
  scroll.value?.invoke('scrollToPosition', { top: 0, behavior: 'instant' });
  void run('connect', { deviceId });
}
</script>

<template>
  <main class="receiver" data-ui-components="guyantools">
    <gt-scrollbar
      ref="scroll"
      class="receiver-scroll"
      :y="true"
      :show-on-hover="true"
      :smooth-wheel="true"
      :size="6"
    >
      <div class="receiver-content">
        <header class="receiver-header">
          <h1>蓝牙音频接收器</h1>
          <gt-button
            v-if="allowed"
            variant="secondary"
            :disabled="!!busy"
            @gt-click="run('settings')"
          >
            <svg slot="prefix" class="receiver-icon" aria-hidden="true" viewBox="0 0 24 24">
              <path d="M6 6 18 18 11 22V2L18 6 6 18" />
            </svg>
            蓝牙设置
          </gt-button>
        </header>

        <section
          class="receiver-status"
          :class="{ connected: active?.connected, connecting: active && !active.connected }"
          role="status"
          aria-live="polite"
        >
          <SignalPath />
          <div class="receiver-summary">
            <h2>{{ title }}</h2>
            <p>{{ hint }}</p>
            <gt-button
              v-if="active"
              variant="secondary"
              :disabled="!!busy && busy !== 'refresh'"
              @gt-click="run('disconnect', { sessionId: active.sessionId })"
              >{{ active.connected ? '断开连接' : '取消连接' }}</gt-button
            >
          </div>
        </section>

        <section v-if="allowed" class="receiver-devices" aria-label="已配对的音频设备">
          <header class="receiver-list-header">
            <h3>已配对的音频设备</h3>
            <gt-button
              variant="ghost"
              size="sm"
              :disabled="!!busy || (!!active && !active.connected)"
              @gt-click="run('refresh')"
            >
              <svg slot="prefix" class="receiver-icon" aria-hidden="true" viewBox="0 0 24 24">
                <path d="M20.5 10A8.5 8.5 0 1 0 20 15M20.5 4v6h-6" />
              </svg>
              {{ busy === 'refresh' ? '刷新中' : '刷新' }}
            </gt-button>
          </header>
          <p v-if="active && feedback" class="receiver-feedback" role="alert">{{ feedback }}</p>
          <ul v-if="devices.length">
            <li
              v-for="device in devices"
              :key="device.id"
              class="receiver-row"
              :class="{
                selected: active?.device.id === device.id,
                connected: active?.connected && active.device.id === device.id,
              }"
            >
              <svg class="receiver-source" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="5.5" y="2.5" width="13" height="19" rx="2.8" />
                <path d="M10.5 18.5h3M10 5h4" />
              </svg>
              <span class="receiver-device-name" :title="device.name" dir="auto">{{
                device.name
              }}</span>
              <span v-if="active?.device.id === device.id" class="receiver-indicator">
                {{ active.connected ? '已连接' : '连接中' }}
              </span>
              <gt-button
                v-else
                variant="primary"
                :aria-label="'连接 ' + device.name"
                :disabled="!!busy || !!active"
                @gt-click="connect(device.id)"
                >连接</gt-button
              >
            </li>
          </ul>
          <p
            v-if="active?.connected && devices.some((device) => device.id !== active?.device.id)"
            class="receiver-note"
          >
            切换设备前，请先断开当前连接。
          </p>
          <p v-else-if="!devices.length && !busy && !active && !feedback" class="receiver-note">
            这里只列出能向电脑发送媒体音频的设备。蓝牙耳机和音箱通常只接收声音。
          </p>
        </section>
      </div>
    </gt-scrollbar>
  </main>
</template>
