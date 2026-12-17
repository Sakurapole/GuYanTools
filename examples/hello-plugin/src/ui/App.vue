<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';

const { api } = defineProps<{ api: PluginRuntimeApi }>();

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
    count.value = Number((await api.storage.get('greetingCount')) ?? 0);
  } catch (error) {
    commandError.value = error instanceof Error ? error.message : String(error);
  }
  try {
    workspace.value = await api.workspace.getCurrent();
  } catch (error) {
    workspaceError.value = error instanceof Error ? error.message : String(error);
  }
});

async function greet() {
  busy.value = true;
  commandError.value = '';
  try {
    const next = count.value + 1;
    const response = await api.commands.execute(
      'guyantools.hello-plugin.greet',
      { count: next }
    );
    greeting.value = String((response.result as { message?: string } | undefined)?.message ?? '问候已完成');
    await api.storage.set('greetingCount', next);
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
    const response = await api.network.fetch({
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
        <article class="hello-plugin__card">
          <div class="hello-plugin__card-head"><span>01</span><h2>命令与私有存储</h2></div>
          <p>页面通过 commands.execute 调用 sandbox Worker，并用 storage.self 保存调用次数。</p>
          <p class="hello-plugin__message" aria-live="polite">{{ greeting }}</p>
          <p class="hello-plugin__counter">已保存 <strong>{{ count }}</strong> 次问候</p>
          <p v-if="commandError" class="hello-plugin__error" role="alert">{{ commandError }}</p>
          <button type="button" data-action-key="greet" :disabled="busy" @click="greet">
            {{ busy ? '执行中…' : `发送第 ${count + 1} 次问候` }}
          </button>
        </article>

        <article class="hello-plugin__card">
          <div class="hello-plugin__card-head"><span>02</span><h2>当前工作区</h2></div>
          <p>通过 workspace.getCurrent 读取宿主提供的工作区摘要。</p>
          <div v-if="workspace" class="hello-plugin__result">
            <strong>{{ workspace.name }}</strong>
            <span>{{ workspace.workspaceKey }}</span>
          </div>
          <p v-else-if="workspaceError" class="hello-plugin__error" role="alert">{{ workspaceError }}</p>
          <p v-else class="hello-plugin__muted">正在读取工作区…</p>
          <span class="hello-plugin__api">api.workspace.getCurrent()</span>
        </article>

        <article class="hello-plugin__card hello-plugin__card--network">
          <div class="hello-plugin__card-head"><span>03</span><h2>宿主网络请求</h2></div>
          <p>经 network.fetch 请求无需密钥的公开 JSONPlaceholder 数据。网络权限由用户审批，目标地址由宿主检查。</p>
          <div class="hello-plugin__network-row">
            <span :class="['hello-plugin__status', `hello-plugin__status--${networkStatus}`]">{{ todoStatus }}</span>
            <button type="button" data-action-key="load-todo" :disabled="networkStatus === 'loading'" @click="loadTodo">
              {{ networkStatus === 'error' ? '重试请求' : todo ? '重新请求' : '请求公开数据' }}
            </button>
          </div>
          <p v-if="networkError" class="hello-plugin__error" role="alert">{{ networkError }}</p>
          <div v-if="todo" class="hello-plugin__result hello-plugin__result--todo">
            <strong>{{ todo.title }}</strong>
            <span>Todo #{{ todo.id }} · {{ todo.completed ? '已完成' : '未完成' }}</span>
          </div>
          <span class="hello-plugin__api">api.network.fetch({ url, responseType: 'json' })</span>
        </article>
      </section>

      <footer class="hello-plugin__footer">
        所有宿主调用均经过类型化 SDK API 和插件权限检查；此示例不直接访问 Node 或 Electron。
      </footer>
    </div>
  </main>
</template>
