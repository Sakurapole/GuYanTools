<script lang="ts" setup>
import { watch } from 'vue';
import { useRouter } from 'vue-router';
import UiButton from '../../components/ui/UiButton.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import DesktopGlyph from './DesktopGlyph.vue';
import { provideDesktopPanel } from './useDesktopPanel';
import DesktopCards from './DesktopCards.vue';
import DesktopRules from './DesktopRules.vue';
import DesktopAppearance from './DesktopAppearance.vue';
import DesktopBackups from './DesktopBackups.vue';
import DesktopPreferences from './DesktopPreferences.vue';
import DesktopExtensions from './DesktopExtensions.vue';

const router = useRouter();
const { active, snapshot, available, disabled, loading, error, tab, read, apply, ask, stop } =
  provideDesktopPanel();
watch(
  () => router.currentRoute?.value,
  (route) => {
    if (route?.path === '/desktop-widgets' && route.query.section === 'plugins')
      tab.value = 'plugins';
  },
  { immediate: true }
);
const tabs = [
  { key: 'cards', label: '我的组件' },
  { key: 'rules', label: '整理规则' },
  { key: 'appearance', label: '外观' },
  { key: 'files', label: '备份与文件' },
  { key: 'settings', label: '偏好' },
  { key: 'plugins', label: '扩展组件' },
];
const sections = tabs.map(({ key, label }) => ({ value: key, label }));
</script>

<template>
  <main class="desktop-config">
    <header class="dw-head">
      <div class="dw-identity">
        <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
          <rect x="2" y="3" width="17" height="12" rx="3" fill="currentColor" />
          <rect x="22" y="3" width="8" height="12" rx="3" fill="currentColor" opacity=".4" />
          <rect x="2" y="18" width="10" height="11" rx="3" fill="currentColor" opacity=".55" />
          <rect x="15" y="18" width="15" height="11" rx="3" fill="currentColor" opacity=".8" />
        </svg>
        <h1>桌面组件</h1>
        <span class="dw-state" :class="{ live: snapshot?.ready }">{{
          loading
            ? '正在连接'
            : snapshot?.busy
              ? '处理中'
              : snapshot?.ready
                ? '运行中'
                : snapshot
                  ? '载入中'
                  : '未运行'
        }}</span>
      </div>
      <div v-if="snapshot" class="dw-tools">
        <label class="dw-show"
          ><span>显示<span class="dw-long">组件</span></span
          ><UiSwitch
            :model-value="snapshot.showing"
            aria-label="显示桌面组件"
            :disabled="disabled"
            @update:model-value="apply({ key: 'toggle' })"
        /></label>
        <UiButton
          size="sm"
          aria-label="刷新桌面"
          :disabled="disabled"
          @click="apply({ key: 'refresh' })"
          >刷新<span class="dw-long">桌面</span></UiButton
        >
        <UiButton
          size="sm"
          aria-label="查看桌面"
          :disabled="disabled"
          @click="apply({ key: 'show-desktop' })"
          >查看桌面</UiButton
        >
        <UiButton
          size="sm"
          variant="ghost"
          aria-label="独立设置窗口"
          :disabled="disabled"
          @click="apply({ key: 'open' })"
          ><template #prefix><DesktopGlyph name="open" :size="14" class="dw-long" /></template
          >独立<span class="dw-long">设置</span>窗口</UiButton
        >
      </div>
    </header>
    <nav class="dw-tabs" aria-label="桌面管理">
      <div class="dw-tab-strip"><UiTabs v-model="tab" variant="line" :items="tabs" /></div>
      <label class="dw-tab-picker"
        >设置页面
        <UiSelect
          :model-value="tab"
          :options="sections"
          aria-label="设置页面"
          size="sm"
          @update:model-value="tab = String($event)"
        />
      </label>
    </nav>
    <aside v-if="error" class="dw-notice warn" role="alert">
      <span>{{ error }}</span>
      <div class="dw-tools">
        <UiButton size="sm" v-if="available" @click="read(false)">重新连接</UiButton
        ><UiButton size="sm" variant="ghost" @click="error = ''">关闭</UiButton>
      </div>
    </aside>
    <aside v-if="snapshot?.external" class="dw-notice warn" role="status">
      其他程序正在管理图标。收纳盒仍可使用，退出另一程序后会自动接管。
    </aside>
    <aside v-if="snapshot?.readOnly" class="dw-notice warn">
      配置暂时只读。检查存储权限后重启桌面组件。
    </aside>
    <aside class="dw-notice warn" v-if="snapshot?.importPrompt">
      <strong>{{ snapshot.importPrompt }}</strong>
      <div class="dw-tools">
        <UiButton size="sm" :disabled="disabled" @click="apply({ key: 'cancel-import' })"
          >取消</UiButton
        >
        <UiButton
          size="sm"
          :disabled="disabled"
          @click="
            ask(
              { key: 'apply-import' },
              snapshot.importPrompt,
              '这会替换当前配置，实际文件和撤销记录保持不变。',
              '应用导入'
            )
          "
          >查看并确认</UiButton
        >
      </div>
    </aside>
    <section class="dw-body">
      <DesktopExtensions v-if="active && tab === 'plugins'" />
      <div v-else-if="!snapshot?.ready" class="dw-empty">
        <DesktopGlyph name="monitor" :size="42" />
        <h2>
          {{
            loading || snapshot
              ? '正在连接桌面…'
              : available
                ? '桌面组件已停止'
                : '桌面组件暂不可用'
          }}
        </h2>
        <p v-if="!loading && !snapshot">
          {{
            available
              ? '启动时恢复上次的布局和规则。'
              : '此功能需要 Windows Explorer 和已启用的内置桌面引擎。'
          }}
        </p>
        <UiButton v-if="available && !loading && !snapshot" variant="primary" @click="read(true)"
          >启动桌面组件</UiButton
        >
        <UiButton v-else-if="!loading && !available" @click="router.push('/plugins')"
          >检查插件状态</UiButton
        >
      </div>
      <DesktopCards v-else-if="tab === 'cards'" />
      <DesktopRules v-else-if="tab === 'rules'" />
      <DesktopAppearance v-else-if="tab === 'appearance'" />
      <DesktopBackups v-else-if="tab === 'files'" />
      <DesktopPreferences v-else-if="tab === 'settings'" @stop="stop" />
    </section>
    <footer v-if="snapshot" class="dw-foot" :class="{ warn: snapshot.warning }" role="status">
      <span>{{
        snapshot.status || (snapshot.busy ? '正在处理…' : '虚拟分组保留原始文件位置')
      }}</span>
      <span
        >{{ snapshot.monitors.length }} 块屏幕 ·
        {{ snapshot.options.watch ? '实时刷新' : '手动刷新' }}</span
      >
    </footer>
  </main>
</template>
<style lang="scss">
@use './desktop_widgets.scss';
</style>
