<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Wifi, X } from '@lucide/vue';
import type { AndroidDevice } from '@/contracts/android-tools';
import UiButton from '../../../components/ui/UiButton.vue';
import UiDialog from '../../../components/ui/UiDialog.vue';
import UiInput from '../../../components/ui/UiInput.vue';
import { androidErrorMessage } from '../android_errors';

const emit = defineEmits<{
  close: [];
  connected: [devices: AndroidDevice[], address: string];
  paired: [];
}>();
const pairing = ref(false);
const paired = ref(false);
const pairAddress = ref('');
const address = ref('');
const code = ref('');
const error = ref('');
const busy = ref(false);
const disabled = computed(() => {
  const endpoint = (pairing.value ? pairAddress.value : address.value).trim();
  return (
    busy.value ||
    !/^\S+:[1-9]\d{0,4}$/.test(endpoint) ||
    (pairing.value && !/^\d{6}$/.test(code.value))
  );
});

function switchMode(pair: boolean) {
  if (busy.value) return;
  pairing.value = pair;
  code.value = '';
  error.value = '';
}

async function submit() {
  if (disabled.value) return;
  error.value = '';
  busy.value = true;
  try {
    if (pairing.value) {
      const request = window.androidApi.pairWireless({
        address: pairAddress.value.trim(),
        code: code.value,
      });
      code.value = '';
      await request;
      paired.value = true;
      pairing.value = false;
      address.value = pairAddress.value.trim().split(':')[0] + ':';
      emit('paired');
    } else {
      const target = address.value.trim();
      const devices = await window.androidApi.connectWireless(target);
      emit('connected', devices, target);
      emit('close');
    }
  } catch (cause) {
    error.value = androidErrorMessage(cause);
  } finally {
    code.value = '';
    busy.value = false;
  }
}
</script>

<template>
  <UiDialog
    :model-value="true"
    aria-label="无线连接"
    :width="442"
    max-width="calc(100vw - 28px)"
    :close-on-esc="!busy"
    :close-on-mask="!busy"
    @close="emit('close')"
  >
    <template #header>
      <div class="wireless-title">
        <Wifi :size="19" /> 无线连接
        <button type="button" :disabled="busy" aria-label="关闭" @click="emit('close')">
          <X :size="18" />
        </button>
      </div>
    </template>
    <div class="wireless-body" data-testid="wireless-dialog">
      <div class="modes" role="group" aria-label="无线调试">
        <button
          type="button"
          :aria-pressed="!pairing"
          :disabled="busy"
          data-testid="wireless-connect-mode"
          @click="switchMode(false)"
        >
          直接连接
        </button>
        <button
          type="button"
          :aria-pressed="pairing"
          :disabled="busy"
          data-testid="wireless-pair-mode"
          @click="switchMode(true)"
        >
          配对新设备
        </button>
      </div>
      <p v-if="pairing">
        请在 Android 11 或更高版本的手机上打开「开发者选项 → 无线调试 →
        使用配对码配对设备」，保持配对窗口打开。
      </p>
      <template v-else>
        <p v-if="paired" class="success" role="status">
          配对成功。若设备已自动出现，可关闭此窗口并选择设备。
        </p>
        <p>
          请将手机和电脑接入同一局域网。首次使用先配对，再输入手机「无线调试」主页上的 IP
          地址和连接端口。
        </p>
      </template>
      <label v-if="pairing"
        >配对地址
        <UiInput
          v-model="pairAddress"
          aria-label="配对地址"
          data-testid="pair-address"
          placeholder="192.168.1.8:38291"
          :disabled="busy"
          :spellcheck="false"
        />
      </label>
      <label v-if="pairing"
        >六位配对码
        <input
          v-model="code"
          data-testid="pair-code"
          type="password"
          maxlength="6"
          inputmode="numeric"
          autocomplete="one-time-code"
          placeholder="输入手机显示的 6 位数字"
          :disabled="busy"
          @keydown.enter.prevent="submit"
        />
      </label>
      <label v-else
        >连接地址
        <UiInput
          v-model="address"
          aria-label="连接地址"
          data-testid="connect-address"
          placeholder="192.168.1.8:37191"
          :disabled="busy"
          :spellcheck="false"
          @keydown.enter.prevent="submit"
        />
      </label>
      <p class="hint">
        {{
          pairing
            ? '配对端口只在本次配对时使用。'
            : '连接端口与配对端口不同。已启用 ADB TCP/IP 的设备也可直接连接。'
        }}
      </p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <div class="wireless-actions">
        <UiButton variant="secondary" :disabled="busy" @click="emit('close')">取消</UiButton>
        <UiButton
          variant="primary"
          :disabled="disabled"
          data-testid="wireless-submit"
          @click="submit"
        >
          {{ pairing ? (busy ? '正在配对…' : '配对') : busy ? '正在连接…' : '连接设备' }}
        </UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<style lang="scss" scoped>
.wireless-title,
.wireless-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--ui-text-primary);
}
.wireless-title {
  padding: 14px 22px;
  font-size: 16px;
  font-weight: 600;
}
button {
  display: grid;
  place-items: center;
  border-radius: 7px;
  padding: 5px;
  border: 0;
  color: inherit;
  font: inherit;
  background: none;
  cursor: pointer;
  &:hover {
    background: var(--ui-surface-overlay);
  }
  &:disabled {
    cursor: default;
  }
  &:focus-visible {
    outline: 2px solid var(--primary-color);
  }
}
.wireless-title button {
  margin-inline-start: auto;
}
.wireless-body {
  display: grid;
  gap: 14px;
  max-height: calc(100vh - 175px);
  padding: 18px 22px;
  overflow: auto;
  font-size: 13px;
  color: var(--ui-text-primary);
  line-height: 1.65;
  label {
    display: grid;
    gap: 6px;
    font-weight: 550;
  }
  input {
    width: 100%;
    box-sizing: border-box;
    min-height: var(--ui-control-height-md);
    padding: 0 12px;
    border: 1px solid var(--ui-border-subtle);
    border-radius: var(--ui-radius-sm, 7px);
    background: var(--ui-surface-base-muted);
    color: inherit;
    font: inherit;
    &:focus {
      outline: 2px solid var(--primary-color);
    }
  }
  p {
    margin: 0;
    color: var(--ui-text-secondary);
  }
  .hint {
    font-size: 12px;
  }
  .error {
    color: var(--ui-state-error, var(--gt-color-danger));
  }
  .success {
    color: var(--ui-state-success);
  }
}
.modes {
  display: flex;
  padding: 4px;
  gap: 3px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--primary-color) 12%, var(--ui-surface-base-muted));
  button {
    flex: 1;
  }
  [aria-pressed='true'] {
    background: var(--ui-surface-base);
    font-weight: 600;
    box-shadow: 0 1px 3px var(--ui-border-subtle);
  }
}
.wireless-actions {
  justify-content: flex-end;
  padding: 14px 22px;
}
</style>
