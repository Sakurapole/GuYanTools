<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { UiButton, UiCard } from '@guyantools/ui-vue';

type Workspace = { workspaceKey: string; name: string };
type PublicTodo = { userId: number; id: number; title: string; completed: boolean };

const count = ref(0);
const greeting = ref('点击按钮，向沙箱 Worker 发送命令。');
const workspace = ref<Workspace | null>(null);
const workspaceError = ref('');
const todo = ref<PublicTodo | null>(null);
const networkError = ref('');
const networkStatus = ref<'idle' | 'loading' | 'success' | 'error'>('idle');
const commandError = ref('');
const busy = ref(false);
const todoStatus = computed(() => ({
  idle: '尚未请求',
  loading: '正在通过宿主网络服务请求…',
  success: '请求成功',
  error: '请求失败，可重试',
})[networkStatus.value]);

onMounted(async () => {
  try {
    count.value = Number((await window.pluginAPI!.storage.get('greetingCount')) ?? 0);
  } catch (error) {
    commandError.value = error instanceof Error ? error.message : String(error);
  }
  try {
    workspace.value = await window.pluginAPI!.workspace.getCurrent();
  } catch (error) {
    workspaceError.value = error instanceof Error ? error.message : String(error);
  }
});

async function greet() {
  busy.value = true;
  commandError.value = '';
  try {
    const next = count.value + 1;
    const response = await window.pluginAPI!.commands.execute(
      'guyantools.hello-plugin.greet',
      { count: next }
    );
    greeting.value = String((response.result as { message?: string } | undefined)?.message ?? '问候已完成');
    await window.pluginAPI!.storage.set('greetingCount', next);
    count.value = next;
  } catch (error) {
    commandError.value = error instanceof Error ? error.message : String(error);
  } finally {
    busy.value = false;
  }
}

async function loadTodo() {
  networkStatus.value = 'loading';
  networkError.value = '';
  todo.value = null;
  try {
    const response = await window.pluginAPI!.network.fetch({
      url: 'https://jsonplaceholder.typicode.com/todos/1',
      method: 'GET',
      responseType: 'json',
      timeoutMs: 12000,
      maxBytes: 64 * 1024,
    });
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`HTTP ${response.status}`);
    }
    todo.value = response.body as PublicTodo;
    networkStatus.value = 'success';
  } catch (error) {
    networkError.value = error instanceof Error ? error.message : String(error);
    networkStatus.value = 'error';
  }
}
</script>

<template>
  <main class="hello-plugin">
    <div class="hello-plugin__content">
      <header class="hello-plugin__header">
        <p class="hello-plugin__eyebrow">GUYANTOOLS · 插件开发示例</p>
        <h1>你好，插件开发者</h1>
        <p>同一个页面中体验命令、私有存储、工作区读取和受控网络请求。</p>
      </header>

      <section class="hello-plugin__grid">
        <UiCard class="hello-plugin__card">
          <div class="hello-plugin__card-head"><span>01</span><h2>命令与私有存储</h2></div>
          <p>页面通过 commands.execute 调用 sandbox Worker，并用 storage.self 保存调用次数。</p>
          <p class="hello-plugin__message" aria-live="polite">{{ greeting }}</p>
          <p class="hello-plugin__counter">已保存 <strong>{{ count }}</strong> 次问候</p>
          <p v-if="commandError" class="hello-plugin__error" role="alert">{{ commandError }}</p>
          <UiButton variant="primary" :disabled="busy" @click="greet">
            {{ busy ? '执行中…' : `发送第 ${count + 1} 次问候` }}
          </UiButton>
        </UiCard>

        <UiCard class="hello-plugin__card">
          <div class="hello-plugin__card-head"><span>02</span><h2>当前工作区</h2></div>
          <p>通过 workspace.getCurrent 读取宿主提供的工作区摘要。</p>
          <div v-if="workspace" class="hello-plugin__result">
            <strong>{{ workspace.name }}</strong>
            <code>{{ workspace.workspaceKey }}</code>
          </div>
          <p v-else-if="workspaceError" class="hello-plugin__error" role="alert">{{ workspaceError }}</p>
          <p v-else class="hello-plugin__muted">正在读取工作区…</p>
          <code class="hello-plugin__api">window.pluginAPI.workspace.getCurrent()</code>
        </UiCard>

        <UiCard class="hello-plugin__card hello-plugin__card--network">
          <div class="hello-plugin__card-head"><span>03</span><h2>宿主网络请求</h2></div>
          <p>经 network.fetch 请求无需密钥的公开 JSONPlaceholder 数据。网络权限由用户审批，目标地址由宿主检查。</p>
          <div class="hello-plugin__network-row">
            <span :class="['hello-plugin__status', `hello-plugin__status--${networkStatus}`]">{{ todoStatus }}</span>
            <UiButton variant="secondary" :disabled="networkStatus === 'loading'" @click="loadTodo">
              {{ networkStatus === 'error' ? '重试请求' : todo ? '重新请求' : '请求公开数据' }}
            </UiButton>
          </div>
          <p v-if="networkError" class="hello-plugin__error" role="alert">{{ networkError }}</p>
          <div v-if="todo" class="hello-plugin__result hello-plugin__result--todo">
            <strong>{{ todo.title }}</strong>
            <span>Todo #{{ todo.id }} · {{ todo.completed ? '已完成' : '未完成' }}</span>
          </div>
          <code class="hello-plugin__api">window.pluginAPI.network.fetch({ url, responseType: 'json' })</code>
        </UiCard>
      </section>

      <footer class="hello-plugin__footer">
        所有宿主调用均经过类型化 preload API 和插件权限检查；此示例不直接访问 Node 或 Electron。
      </footer>
    </div>
  </main>
</template>

<style scoped>
.hello-plugin { min-height: 100vh; box-sizing: border-box; padding: clamp(22px, 5vw, 64px); background: var(--gt-color-background); color: var(--gt-color-text); }
.hello-plugin__content { width: min(1100px, 100%); margin: 0 auto; }
.hello-plugin__header { max-width: 720px; margin-bottom: 30px; }
.hello-plugin__eyebrow { margin: 0 0 12px; color: var(--gt-color-primary); font-size: 11px; font-weight: 800; letter-spacing: .14em; }
h1 { margin: 0 0 10px; font-size: clamp(28px, 4vw, 42px); line-height: 1.12; letter-spacing: -.04em; }
.hello-plugin__header > p:last-child, .hello-plugin__card > p { color: var(--gt-color-text-secondary, #64748b); line-height: 1.65; }
.hello-plugin__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.hello-plugin__card { min-width: 0; padding: 22px; }
.hello-plugin__card--network { grid-column: 1 / -1; }
.hello-plugin__card-head { display: flex; align-items: center; gap: 10px; }
.hello-plugin__card-head > span { display: grid; width: 28px; height: 28px; place-items: center; border-radius: 9px; color: var(--gt-color-primary); background: color-mix(in srgb, var(--gt-color-primary) 12%, transparent); font-size: 11px; font-weight: 800; }
h2 { margin: 0; font-size: 16px; }
.hello-plugin__message { margin: 22px 0 8px; font-weight: 650; }
.hello-plugin__counter { font-size: 13px; }
.hello-plugin__counter strong { color: var(--gt-color-primary); }
.hello-plugin__result { display: grid; gap: 6px; padding: 13px; margin: 16px 0; border: 1px solid var(--gt-color-outline-variant, #dbe1e8); border-radius: 12px; background: color-mix(in srgb, var(--gt-color-primary) 5%, var(--gt-color-background)); }
.hello-plugin__result code, .hello-plugin__api { overflow-wrap: anywhere; color: var(--gt-color-text-secondary, #64748b); font-size: 11px; }
.hello-plugin__result--todo span { color: var(--gt-color-text-secondary, #64748b); font-size: 12px; }
.hello-plugin__network-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin: 18px 0 12px; }
.hello-plugin__status { font-size: 12px; color: var(--gt-color-text-secondary, #64748b); }
.hello-plugin__status--success { color: var(--gt-color-success, #16804a); }
.hello-plugin__status--error { color: var(--gt-color-danger, #c73535); }
.hello-plugin__status--loading { color: var(--gt-color-primary); }
.hello-plugin__error { color: var(--gt-color-danger, #c73535) !important; font-size: 12px; overflow-wrap: anywhere; }
.hello-plugin__muted { color: var(--gt-color-text-secondary, #64748b); }
.hello-plugin__api { display: block; margin-top: 15px; }
.hello-plugin__footer { margin-top: 22px; color: var(--gt-color-text-secondary, #64748b); font-size: 11px; line-height: 1.6; }
@media (max-width: 640px) { .hello-plugin__grid { grid-template-columns: minmax(0, 1fr); } .hello-plugin__card--network { grid-column: auto; } }
</style>
