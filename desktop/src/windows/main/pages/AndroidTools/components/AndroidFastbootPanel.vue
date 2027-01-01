<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { RefreshCw, Zap } from '@lucide/vue';
import type { AndroidDevice } from '@/contracts/android-tools';
import UiButton from '../../../components/ui/UiButton.vue';
import UiSelect from '../../../components/ui/UiSelect.vue';
import { useConfirmDialog } from '../../../composables/useConfirmDialog';
import { androidErrorMessage } from '../android_errors';

const { show } = useConfirmDialog();
const devices = ref<AndroidDevice[]>([]);
const selected = ref('');
const variables = [
  'product',
  'current-slot',
  'slot-count',
  'secure',
  'unlocked',
  'version',
  'serialno',
].map((value) => ({ value, label: value }));
const name = ref('product');
const values = ref<Record<string, string>>({});
const busy = ref(false);
const error = ref('');
const options = computed(() =>
  devices.value.map(({ serial }) => ({ label: serial, value: serial }))
);
let disposed = false;

function select(serial: string) {
  selected.value = serial;
  values.value = {};
  error.value = '';
}

async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await action();
  } catch (cause) {
    error.value = androidErrorMessage(cause);
  } finally {
    busy.value = false;
  }
}

function scan() {
  return run(async () => {
    devices.value = await window.androidApi.getFastbootDevices();
    select(
      devices.value.find((item) => item.serial === selected.value)?.serial ??
        devices.value[0]?.serial ??
        ''
    );
  });
}

function readVariable() {
  if (!selected.value) return;
  void run(async () => {
    const result = await window.androidApi.fastbootGetVars(selected.value, [name.value]);
    values.value[name.value] = result[name.value] || '设备未返回该变量';
  });
}

function reboot(target: 'system' | 'bootloader') {
  const serial = selected.value;
  if (!serial) return;
  void run(async () => {
    const destination = target === 'system' ? 'Android 系统' : 'Bootloader';
    const confirmed = await show({
      title: '确认重启设备',
      message: '将设备 ' + serial + ' 重启至 ' + destination + '，当前连接会中断。',
      confirmText: '确认重启',
      danger: true,
    });
    if (!confirmed || disposed || selected.value !== serial) return;
    await window.androidApi.fastbootReboot(serial, target);
    devices.value = devices.value.filter((item) => item.serial !== serial);
    select(devices.value[0]?.serial ?? '');
  });
}

onMounted(scan);
onUnmounted(() => {
  disposed = true;
});
defineExpose({ scan });
</script>

<template>
  <section class="fastboot" data-testid="android-function-content-fastboot">
    <header>
      <h3><Zap :size="18" /> Fastboot 设备</h3>
      <UiButton size="sm" :disabled="busy" data-testid="scan-fastboot" @click="scan"
        ><template #prefix><RefreshCw :size="15" /></template>重新扫描</UiButton
      >
    </header>
    <p v-if="!devices.length">
      {{
        busy
          ? '正在操作设备…'
          : '未发现 Fastboot 设备。请将手机切换到 Bootloader 模式，再用 USB 数据线连接并扫描。'
      }}
    </p>
    <template v-else>
      <div class="fields">
        <label
          >设备序列号<UiSelect
            :model-value="selected"
            :options="options"
            :disabled="busy"
            aria-label="Fastboot 设备"
            data-testid="fastboot-device"
            @update:model-value="select(String($event))"
        /></label>
        <label
          >只读变量<UiSelect
            v-model="name"
            :options="variables"
            :disabled="busy"
            aria-label="只读变量"
        /></label>
        <UiButton
          variant="primary"
          :disabled="busy"
          data-testid="read-fastboot"
          @click="readVariable"
          >读取变量</UiButton
        >
      </div>
      <dl v-if="Object.keys(values).length">
        <div v-for="(value, key) in values" :key="key">
          <dt>{{ key }}</dt>
          <dd>{{ value }}</dd>
        </div>
      </dl>
      <div class="reboot">
        <UiButton :disabled="busy" data-testid="reboot-system" @click="reboot('system')"
          >重启至系统</UiButton
        >
        <UiButton :disabled="busy" data-testid="reboot-bootloader" @click="reboot('bootloader')"
          >重启至 Bootloader</UiButton
        >
      </div>
    </template>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </section>
</template>

<style lang="scss" scoped>
.fastboot {
  display: grid;
  gap: 20px;
  border: 1px solid var(--line);
  border-radius: var(--ui-layout-card-radius, 12px);
  padding: 24px;
  background: var(--android-sheen, none), var(--panel);
  box-shadow: var(--android-edge, none);
  backdrop-filter: var(--android-panel-filter, none);
}
header,
h3,
.fields,
.reboot,
dl div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
header {
  justify-content: space-between;
}
p,
h3,
dl,
dd {
  margin: 0;
}
h3 {
  font-weight: 600;
  font-size: 16px;
}
p,
dt {
  color: var(--ui-text-secondary);
  line-height: 1.7;
}
dl div {
  padding: 6px 0;
}
dd {
  overflow-wrap: anywhere;
  user-select: text;
}
dt {
  min-width: 140px;
}
.fields {
  align-items: flex-end;
}
label {
  display: grid;
  gap: 6px;
  flex: 1 1 175px;
  min-width: 0;
}
.reboot {
  padding-top: 18px;
  border-top: 1px solid var(--line);
}
.error {
  color: var(--ui-state-error, var(--gt-color-danger));
}
</style>
