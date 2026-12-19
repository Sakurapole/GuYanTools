<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { FileGrant, PluginRuntimeApi } from '@guyantools/plugin-sdk';

const props = defineProps<{ api: PluginRuntimeApi }>();
const inputGrant = ref<FileGrant | null>(null);
const outputGrant = ref<FileGrant | null>(null);
const recursive = ref(true);
const busy = ref(false);
const status = ref<'idle' | 'running' | 'success' | 'warning' | 'error'>('idle');
const message = ref('请先配置 ncmdump.exe，然后选择 NCM 输入目录和音频输出目录。');
const details = ref('');
const permissionMessage = ref('');
const executableConfigured = ref(false);
const executableName = ref('');
const canRun = computed(() =>
  Boolean(inputGrant.value && outputGrant.value && executableConfigured.value && !busy.value)
);

async function refreshExecutableStatus() {
  try {
    const result = await props.api.process.getStatus('ncmdump');
    executableConfigured.value = result.configured && result.available;
    executableName.value = result.name ?? '';
  } catch {
    executableConfigured.value = false;
    executableName.value = '';
  }
}

async function configureExecutable() {
  permissionMessage.value = '';
  try {
    const result = await props.api.process.pickExecutable('ncmdump');
    executableConfigured.value = result.configured && result.available;
    executableName.value = result.name ?? '';
    message.value = executableConfigured.value ? '已配置 ncmdump，可开始转换。' : message.value;
  } catch (error) {
    details.value = error instanceof Error ? error.message : String(error);
  }
}

async function pickInput() {
  permissionMessage.value = '';
  const grant = await props.api.files.pickDirectoryGrant('read');
  if (grant) inputGrant.value = grant;
}

async function pickOutput() {
  permissionMessage.value = '';
  const grant = await props.api.files.pickDirectoryGrant('write');
  if (grant) outputGrant.value = grant;
}

async function revoke(grant: FileGrant | null) {
  if (!grant) return;
  await props.api.files.revoke(grant.id).catch(() => undefined);
}

async function clearSelection() {
  await Promise.all([revoke(inputGrant.value), revoke(outputGrant.value)]);
  inputGrant.value = null;
  outputGrant.value = null;
  status.value = 'idle';
  message.value = executableConfigured.value
    ? '请选择 NCM 输入目录和音频输出目录。'
    : '请先配置 ncmdump.exe，然后选择输入和输出目录。';
  details.value = '';
  permissionMessage.value = '';
}

async function convert() {
  if (!inputGrant.value || !outputGrant.value || busy.value) return;
  busy.value = true;
  status.value = 'running';
  message.value = '正在调用 ncmdump 转换，请不要关闭页面。';
  details.value = '';
  permissionMessage.value = '';
  try {
    const result = await props.api.process.run({
      executableId: 'ncmdump',
      args: [
        '-d',
        { grantId: inputGrant.value.id, mode: 'read' },
        '-o',
        { grantId: outputGrant.value.id, mode: 'write' },
        ...(recursive.value ? ['-r'] : []),
      ],
      timeoutMs: 15 * 60 * 1000,
    });
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    details.value = output || 'ncmdump 没有返回额外输出。';
    if (result.exitCode === 0) {
      status.value = result.stderr ? 'warning' : 'success';
      message.value = result.stderr
        ? '转换完成，但上游报告了警告。'
        : '转换完成，源 NCM 文件未删除。';
    } else {
      status.value = 'error';
      message.value = '转换失败，源文件未删除。退出码：' + String(result.exitCode);
    }
  } catch (error) {
    status.value = 'error';
    const text = error instanceof Error ? error.message : String(error);
    if (text.includes('PERMISSION')) {
      permissionMessage.value = '尚未批准“运行插件包内 EXE”权限，请在插件详情中确认后重试。';
      message.value = '需要用户确认外部工具权限。';
    } else if (text.includes('UNAVAILABLE')) {
      message.value = '尚未配置可用的 ncmdump.exe，请点击上方“配置 EXE 路径”。';
    } else {
      message.value = '调用 ncmdump 失败，源文件未删除。';
    }
    details.value = text;
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  void refreshExecutableStatus();
});

async function openUpstream() {
  await props.api.system.openExternal('https://github.com/taurusxin/ncmdump');
}

onUnmounted(() => {
  void props.api.process.stop().catch(() => undefined);
  void Promise.all([revoke(inputGrant.value), revoke(outputGrant.value)]);
});
</script>

<template>
  <main class="ncmdump-page">
    <header class="hero">
      <div>
        <p class="eyebrow">第三方插件 · ncmdump v2.0.0 CLI</p>
        <h1>NCM 音频转换</h1>
        <p class="subtitle">把网易云音乐 NCM 文件转换为 MP3、FLAC 等正常音频格式。</p>
      </div>
      <button type="button" class="link-button" data-action-key="upstream" @click="openUpstream">
        查看上游仓库 ↗
      </button>
    </header>

    <section class="notice" role="note">
      <strong>安全提示</strong>
      <span
        >此插件会在你确认后运行已配置的
        ncmdump.exe。程序以当前用户身份运行；目标文件可能被同名文件覆盖，源 NCM 不会被删除。</span
      >
    </section>

    <section class="tool-config card">
      <div>
        <span class="label">ncmdump 可执行文件</span
        ><strong>{{ executableConfigured ? executableName : '尚未配置' }}</strong>
      </div>
      <button type="button" data-action-key="configure-executable" @click="configureExecutable">
        {{ executableConfigured ? '更换路径' : '配置 EXE 路径' }}
      </button>
    </section>

    <section class="workspace">
      <article class="card">
        <div class="card-heading">
          <span class="step">1</span>
          <div>
            <h2>选择目录</h2>
            <p>输入目录只读，输出目录只写，二者可分开授权。</p>
          </div>
        </div>
        <div class="path-row">
          <div>
            <span class="label">NCM 输入目录</span
            ><strong>{{ inputGrant ? '已授权目录' : '尚未选择' }}</strong>
          </div>
          <button type="button" data-action-key="pick-input" @click="pickInput">选择目录</button>
        </div>
        <div class="path-row">
          <div>
            <span class="label">音频输出目录</span
            ><strong>{{ outputGrant ? '已授权目录' : '尚未选择' }}</strong>
          </div>
          <button type="button" data-action-key="pick-output" @click="pickOutput">选择目录</button>
        </div>
        <label class="check-row"
          ><input v-model="recursive" type="checkbox" />包含输入目录下的子目录</label
        >
      </article>

      <article class="card run-card">
        <div class="card-heading">
          <span class="step">2</span>
          <div>
            <h2>开始转换</h2>
            <p>默认保留源文件，不联网获取封面或元数据。</p>
          </div>
        </div>
        <button
          type="button"
          class="primary"
          data-action-key="convert"
          :disabled="!canRun"
          @click="convert"
        >
          {{ busy ? '转换中…' : '开始转换' }}
        </button>
        <button
          type="button"
          class="secondary"
          data-action-key="clear"
          :disabled="busy"
          @click="clearSelection"
        >
          清除选择
        </button>
        <p class="status" :data-status="status" role="status">{{ message }}</p>
        <p v-if="permissionMessage" class="permission" role="alert">{{ permissionMessage }}</p>
        <pre v-if="details" class="details">{{ details }}</pre>
      </article>
    </section>

    <footer>
      <span>上游许可证：MIT · ncmdump 逻辑和二进制由第三方提供</span
      ><span>当前平台：Windows x64</span>
    </footer>
  </main>
</template>
