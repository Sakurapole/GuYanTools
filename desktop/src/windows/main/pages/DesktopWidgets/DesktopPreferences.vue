<script lang="ts" setup>
import { ref, watch } from 'vue';
import type { DesktopOptions, DesktopKey } from '@/contracts/desktop_widgets';
import UiButton from '../../components/ui/UiButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import { useDesktopPanel } from './useDesktopPanel';
defineEmits<{ stop: [] }>();
const { snapshot, apply, readonly, startup, setStartup } = useDesktopPanel();
const toggle = ref(''),
  refresh = ref('');
watch(
  [() => snapshot.value?.options.toggleKey, () => snapshot.value?.options.refreshKey],
  ([a, b]) => {
    toggle.value = a ?? '';
    refresh.value = b ?? '';
  },
  { immediate: true }
);
const sorts = ['按名称', '最近修改优先', '按分类'].map((label, value) => ({ label, value }));
const groups: { label: string; rows: [keyof DesktopOptions, DesktopKey, string, string?][] }[] = [
  {
    label: '文件与分组',
    rows: [
      ['watch', 'watch', '实时刷新分组', '合并连续的文件变动，减少重复刷新。'],
      ['hidden', 'hidden', '显示隐藏文件', '隐藏文件不会参与实际移动。'],
      ['groupFolders', 'group-folders', '映射目录显示分类标签'],
      ['navigate', 'navigate', '在映射盒中打开子目录'],
    ],
  },
  {
    label: '摆放和交互',
    rows: [
      ['snap', 'snap', '靠近屏幕和组件边缘时吸附'],
      ['adapt', 'adapt', '工作区变化时适配布局'],
      ['hoverExpand', 'hover-expand', '悬停时展开折叠的组件'],
      ['hoverTabs', 'hover-tabs', '悬停时切换分类标签'],
      ['animations', 'animations', '启用动画', '跟随系统的减少动态效果设置。'],
    ],
  },
  {
    label: 'Windows 桌面',
    rows: [
      [
        'doubleClick',
        'double-click',
        '双击桌面空白处隐藏组件和图标',
        '同时隐藏收纳盒、卡片和系统桌面图标，再次双击恢复。',
      ],
      ['desktopMenu', 'desktop-menu', '添加桌面右键菜单', '仅在组件运行期间生效。'],
      ['nativeMenu', 'native-menu', '使用原生组件菜单'],
    ],
  },
];
</script>
<template>
  <div class="dw-section" v-if="snapshot">
    <div class="dw-subhead">
      <h2>启动与运行</h2>
      <UiButton :disabled="readonly" @click="$emit('stop')">停止桌面组件</UiButton>
    </div>
    <div class="dw-row">
      <div>
        <strong>随应用启动</strong>
        <p>只恢复桌面组件，不打开配置窗口。停止本次运行会保留布局。</p>
      </div>
      <UiSwitch :model-value="startup" aria-label="随应用启动" @update:model-value="setStartup" />
    </div>
    <section v-for="group in groups" :key="group.label" class="dw-group">
      <h3>{{ group.label }}</h3>
      <div class="dw-row" v-if="group === groups[0]">
        <span>盒内排序</span>
        <UiSelect
          size="sm"
          :model-value="snapshot.options.sort"
          aria-label="盒内排序"
          :options="sorts"
          :disabled="readonly"
          @update:model-value="apply({ key: 'sort', value: Number($event) })"
        />
      </div>
      <div v-for="[prop, key, label, hint] in group.rows" :key="key" class="dw-row">
        <div>
          <strong>{{ label }}</strong><small v-if="hint">{{ hint }}</small>
        </div>
        <UiSwitch
          :disabled="readonly"
          :aria-label="label"
          :model-value="!!snapshot.options[prop]"
          @update:model-value="apply({ key })"
        />
      </div>
    </section>
    <section class="dw-group">
      <h3>全局快捷键</h3>
      <p>输入组合键，例如 Ctrl+Alt+D。留空可移除对应绑定。</p>
      <div class="dw-row">
        <span>显示或隐藏</span><UiInput aria-label="显示或隐藏快捷键" v-model="toggle" />
      </div>
      <div class="dw-row">
        <span>刷新分组</span><UiInput aria-label="刷新分组快捷键" v-model="refresh" />
      </div>
      <UiButton
        :disabled="readonly || !!(toggle && toggle.toLowerCase() === refresh.toLowerCase())"
        @click="apply({ key: 'shortcuts', shortcuts: [toggle, refresh] })"
        >保存快捷键</UiButton
      >
    </section>
    <section class="dw-group">
      <h3>关于与帮助</h3>
      <p>
        双击标题或合并后的标签可原地改名，按回车或点到别处保存，按 Esc 取消。拖动标题移动组件，把两个标题拖到一起合并。
        单击标签切换，拖出标签分离，按住 Shift 拖动标签可移动整组。
      </p>
      <p>点箭头折叠或展开。拖动盒子左边、右边或底边调整大小，拖动底角同时调整宽高。</p>
      <p>
        在桌面、收纳盒或映射文件夹的空白处拖动可框选图标，按住 Ctrl 追加，按 Esc
        取消。收纳盒里选中的多项可以一起拖到其他盒子或桌面，文件路径保持不变。需要操作盒内图标时，请在“…”中关闭内容区点击穿透。
      </p>
      <p>在收纳盒的“…”菜单中选择“解散收纳盒”，直接在确认框中操作。取消或关闭确认框会保留原布局。</p>
      <p>
        壁纸控制需要运行 Wallpaper Engine。扩展组件从插件平台安装，停用插件时会关闭对应桌面窗口。
      </p>
    </section>
  </div>
</template>
