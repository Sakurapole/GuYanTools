<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { defineCustomElements } from '@guyantools/ui-core';
import UiButton from '../components/ui/UiButton.vue';
import UiCard from '../components/ui/UiCard.vue';
import UiCheckbox from '../components/ui/UiCheckbox.vue';
import UiDialog from '../components/ui/UiDialog.vue';
import UiDrawer from '../components/ui/UiDrawer.vue';
import UiDatePicker from '../components/ui/UiDatePicker.vue';
import UiDateTimePicker from '../components/ui/UiDateTimePicker.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import UiField from '../components/ui/UiField.vue';
import UiIconButton from '../components/ui/UiIconButton.vue';
import UiInput from '../components/ui/UiInput.vue';
import UiMenu from '../components/ui/UiMenu.vue';
import UiMenuItem from '../components/ui/UiMenuItem.vue';
import UiMenuDivider from '../components/ui/UiMenuDivider.vue';
import UiDisclosure from '../components/ui/UiDisclosure.vue';
import UiPopupSurface from '../components/ui/UiPopupSurface.vue';
import UiTooltip from '../components/ui/UiTooltip.vue';
import UiTreeNodeItem from '../components/ui/UiTreeNodeItem.vue';
import UiPersonalizationConfig from '../components/ui/UiPersonalizationConfig.vue';
import UiColorPicker from '../components/ui/UiColorPicker.vue';
import UiFileIcon from '../components/ui/UiFileIcon.vue';
import UiFileInput from '../components/ui/UiFileInput.vue';
import UiFontPicker from '../components/ui/UiFontPicker.vue';
import UiLink from '../components/ui/UiLink.vue';
import UiPanelHeader from '../components/ui/UiPanelHeader.vue';
import UiRadio from '../components/ui/UiRadio.vue';
import UiRange from '../components/ui/UiRange.vue';
import UiScrollbar from '../components/ui/UiScrollbar.vue';
import UiSettingRow from '../components/ui/UiSettingRow.vue';
import UiSliderField from '../components/ui/UiSliderField.vue';
import UiSelect, { type UiSelectOption } from '../components/ui/UiSelect.vue';
import UiStateCard from '../components/ui/UiStateCard.vue';
import UiSwitch from '../components/ui/UiSwitch.vue';
import UiTabs, { type UiTabItem } from '../components/ui/UiTabs.vue';
import UiTagChip from '../components/ui/UiTagChip.vue';
import UiTextarea from '../components/ui/UiTextarea.vue';
import UiTimePicker from '../components/ui/UiTimePicker.vue';
import UiToolbar from '../components/ui/UiToolbar.vue';
import UiTransferBox from '../components/ui/UiTransferBox.vue';
import UiTree from '../components/ui/UiTree.vue';
import UiSuggestInput from '../components/ui/UiSuggestInput.vue';

type ComponentStatus = 'migrated' | 'composition';

type ComparisonComponent = {
  id: string;
  label: string;
  group: '基础' | '表单' | '反馈' | '布局' | '高级';
  status: ComponentStatus;
  description: string;
};

const componentCatalog: ComparisonComponent[] = [
  {
    id: 'button',
    label: 'Button',
    group: '基础',
    status: 'migrated',
    description: '主要操作、次要操作和禁用状态。',
  },
  {
    id: 'icon-button',
    label: 'IconButton',
    group: '基础',
    status: 'migrated',
    description: '紧凑图标入口与可访问标签。',
  },
  {
    id: 'card',
    label: 'Card',
    group: '基础',
    status: 'migrated',
    description: '标题、内容与页脚分区。',
  },
  {
    id: 'field',
    label: 'Field',
    group: '表单',
    status: 'migrated',
    description: '标签、必填标记、提示与错误信息。',
  },
  {
    id: 'input',
    label: 'Input',
    group: '表单',
    status: 'migrated',
    description: '文本输入、前后缀和数字步进器。',
  },
  {
    id: 'textarea',
    label: 'Textarea',
    group: '表单',
    status: 'migrated',
    description: '多行输入、焦点态和调整尺寸。',
  },
  {
    id: 'checkbox',
    label: 'Checkbox',
    group: '表单',
    status: 'migrated',
    description: '复选、半选、禁用状态与说明文本。',
  },
  {
    id: 'radio',
    label: 'Radio',
    group: '表单',
    status: 'migrated',
    description: '单选组的选中状态。',
  },
  {
    id: 'select',
    label: 'Select',
    group: '表单',
    status: 'migrated',
    description: '下拉选项、禁用项、键盘导航与 body 浮层。',
  },
  {
    id: 'date-picker',
    label: 'DatePicker',
    group: '表单',
    status: 'migrated',
    description: '日期触发器、日历浮层、边缘翻转与清除。',
  },
  {
    id: 'time-picker',
    label: 'TimePicker',
    group: '表单',
    status: 'migrated',
    description: '小时分钟选择、步长、快捷现在与浮层定位。',
  },
  {
    id: 'date-time-picker',
    label: 'DateTimePicker',
    group: '表单',
    status: 'migrated',
    description: '日期时间组合、SQL/时间戳格式与双控件同步。',
  },
  {
    id: 'switch',
    label: 'Switch',
    group: '表单',
    status: 'migrated',
    description: '二元开关和尺寸。',
  },
  {
    id: 'tabs',
    label: 'Tabs',
    group: '基础',
    status: 'migrated',
    description: '标签项、激活指示器与切换行为。',
  },
  {
    id: 'empty-state',
    label: 'EmptyState',
    group: '反馈',
    status: 'migrated',
    description: '空内容提示与操作入口。',
  },
  {
    id: 'state-card',
    label: 'StateCard',
    group: '反馈',
    status: 'migrated',
    description: '首页加载、空态和错误态的共同样式契约。',
  },
  {
    id: 'dialog',
    label: 'Dialog',
    group: '基础',
    status: 'migrated',
    description: '遮罩、标题区、内容区、底部操作与关闭行为。',
  },
  {
    id: 'drawer',
    label: 'Drawer',
    group: '基础',
    status: 'migrated',
    description: '侧滑面板、遮罩与关闭行为。',
  },
  {
    id: 'tooltip',
    label: 'Tooltip',
    group: '反馈',
    status: 'migrated',
    description: '触发器提示、定位与可访问描述。',
  },
  {
    id: 'menu',
    label: 'Menu',
    group: '基础',
    status: 'migrated',
    description: '菜单项、键盘导航与外部关闭。',
  },
  {
    id: 'menu-item',
    label: 'MenuItem',
    group: '基础',
    status: 'migrated',
    description: '菜单项状态、快捷键和子菜单入口。',
  },
  {
    id: 'menu-divider',
    label: 'MenuDivider',
    group: '基础',
    status: 'migrated',
    description: '菜单分隔线。',
  },
  {
    id: 'disclosure',
    label: 'Disclosure',
    group: '基础',
    status: 'migrated',
    description: '可展开内容与键盘切换。',
  },
  {
    id: 'popup-surface',
    label: 'PopupSurface',
    group: '基础',
    status: 'migrated',
    description: '统一浮层表面和 body portal。',
  },
  {
    id: 'range',
    label: 'Range',
    group: '表单',
    status: 'migrated',
    description: '范围滑块、步长、键盘与禁用态。',
  },
  {
    id: 'slider-field',
    label: 'SliderField',
    group: '表单',
    status: 'migrated',
    description: '带标签和值显示的范围控件。',
  },
  {
    id: 'scrollbar',
    label: 'Scrollbar',
    group: '布局',
    status: 'migrated',
    description: '自定义滚动区域和滚动条。',
  },
  {
    id: 'panel-header',
    label: 'PanelHeader',
    group: '布局',
    status: 'migrated',
    description: '面板标题、副标题与操作区。',
  },
  {
    id: 'toolbar',
    label: 'Toolbar',
    group: '布局',
    status: 'migrated',
    description: '工具栏分组与响应式排列。',
  },
  {
    id: 'setting-row',
    label: 'SettingRow',
    group: '布局',
    status: 'migrated',
    description: '设置项标签、提示和值控件。',
  },
  {
    id: 'tag-chip',
    label: 'TagChip',
    group: '反馈',
    status: 'migrated',
    description: '标签颜色、删除操作与紧凑尺寸。',
  },
  {
    id: 'link',
    label: 'Link',
    group: '基础',
    status: 'migrated',
    description: '链接状态、外部目标与键盘焦点。',
  },
  {
    id: 'transfer-box',
    label: 'TransferBox',
    group: '高级',
    status: 'migrated',
    description: '双栏批量选择和拖放移动。',
  },
  {
    id: 'tree',
    label: 'Tree',
    group: '高级',
    status: 'migrated',
    description: '树节点展开、选择与无障碍语义。',
  },
  {
    id: 'tree-node-item',
    label: 'TreeNodeItem',
    group: '高级',
    status: 'migrated',
    description: '树节点行、层级缩进与拖放。',
  },
  {
    id: 'file-icon',
    label: 'FileIcon',
    group: '高级',
    status: 'migrated',
    description: '文件类型图标映射。',
  },
  {
    id: 'file-input',
    label: 'FileInput',
    group: '表单',
    status: 'migrated',
    description: '文件选择、取消与文件名展示。',
  },
  {
    id: 'suggest-input',
    label: 'SuggestInput',
    group: '表单',
    status: 'migrated',
    description: '建议过滤、键盘选择与浮层。',
  },
  {
    id: 'color-picker',
    label: 'ColorPicker',
    group: '表单',
    status: 'migrated',
    description: '颜色格式、透明度和色板。',
  },
  {
    id: 'font-picker',
    label: 'FontPicker',
    group: '表单',
    status: 'migrated',
    description: '字体选项过滤、键盘选择与当前值展示。',
  },
  {
    id: 'personalization-config',
    label: 'PersonalizationConfig',
    group: '高级',
    status: 'composition',
    description: '宿主业务组合：个性化背景、主题和预览配置。',
  },
];

const selectedId = ref('state-card');
const selectedComponent = computed(
  () =>
    componentCatalog.find((component) => component.id === selectedId.value) ?? componentCatalog[0]
);
const groupedComponents = computed(() =>
  ['基础', '表单', '反馈', '布局', '高级'].map((group) => ({
    group,
    items: componentCatalog.filter((component) => component.group === group),
  }))
);

const adapterInput = ref('对齐输入值');
const stencilInput = ref('对齐输入值');
const adapterTextarea = ref('对齐多行输入。');
const stencilTextarea = ref('对齐多行输入。');
const adapterChecked = ref(true);
const stencilChecked = ref(true);
const adapterRadio = ref('standard');
const stencilRadio = ref('standard');
const adapterSelect = ref<string | number>('standard');
const stencilSelect = ref<string | number>('standard');
const adapterDate = ref('2026-08-15');
const stencilDate = ref('2026-08-15');
const adapterTime = ref('09:30');
const stencilTime = ref('09:30');
const adapterDateTime = ref<string | number>('2026-08-15T09:30');
const stencilDateTime = ref<string | number>('2026-08-15T09:30');
const adapterSwitch = ref(true);
const stencilSwitch = ref(true);
const adapterRange = ref(42);
const stencilRange = ref(42);
const adapterSlider = ref(42);
const adapterColor = ref('#38bdf8');
const adapterSuggest = ref('');
const adapterTransfer = ref<string[]>(['two']);
const adapterTreeExpanded = ref<string[]>(['root']);
const adapterMenuVisible = ref(true);
const adapterDisclosureOpen = ref(true);
const adapterPopupOpen = ref(true);
const adapterPersonalizationVisible = ref(true);
const stencilSlider = ref(42);
const stencilColor = ref('#38bdf8');
const stencilSuggest = ref('');
const stencilTransfer = ref<string[]>(['two']);
const stencilTreeExpanded = ref<string[]>(['root']);
const adapterSelectedTreeId = ref('');
const stencilSelectedTreeId = ref('');
const adapterFont = ref('monospace');
const stencilFont = ref('monospace');
const adapterFileInput = ref<{ click: () => void } | null>(null);
const stencilFileInput = ref<(HTMLElement & { open: () => Promise<void> }) | null>(null);
const adapterFileName = ref('尚未选择文件');
const stencilFileName = ref('尚未选择文件');
const transferItems = [
  { key: 'one', label: '项目一' },
  { key: 'two', label: '项目二' },
];
const treeNodes = [{ id: 'root', label: '工作区', children: [{ id: 'child', label: '配置文件' }] }];
const fontOptions = [
  { label: '浏览器等宽字体', value: 'monospace' },
  { label: '浏览器无衬线字体', value: 'sans-serif' },
];

function selectedFileName(event: Event): string {
  return (event.target as HTMLInputElement | null)?.files?.[0]?.name ?? '尚未选择文件';
}
function toggleTreeNode(side: 'adapter' | 'stencil', node: { id: string }): void {
  const expanded = side === 'adapter' ? adapterTreeExpanded : stencilTreeExpanded;
  expanded.value = expanded.value.includes(node.id)
    ? expanded.value.filter((id) => id !== node.id)
    : [...expanded.value, node.id];
}

const adapterTab = ref('overview');
const stencilTab = ref('overview');
const stateCardState = ref<'loading' | 'empty' | 'error'>('loading');
const adapterDialogOpen = ref(false);
const stencilDialogOpen = ref(false);
const adapterDrawerOpen = ref(false);
const stencilDrawerOpen = ref(false);

const tabs: UiTabItem[] = [
  { key: 'overview', label: '概览' },
  { key: 'details', label: '详情' },
  { key: 'settings', label: '设置' },
];
const stencilTabs = tabs.map(({ key, label, disabled }) => ({ value: key, label, disabled }));
const selectOptions: UiSelectOption[] = [
  { label: '标准', value: 'standard' },
  { label: '紧凑（禁用）', value: 'compact', disabled: true },
  { label: '高级', value: 'advanced' },
];

function updateStencilText(target: 'input' | 'textarea', event: Event) {
  const value = (event as CustomEvent<{ value: string }>).detail.value;
  if (target === 'input') stencilInput.value = value;
  else stencilTextarea.value = value;
}

function updateStencilChecked(target: 'checkbox' | 'switch', event: Event) {
  const checked = (event as CustomEvent<{ checked: boolean }>).detail.checked;
  if (target === 'checkbox') stencilChecked.value = checked;
  else stencilSwitch.value = checked;
}

function updateStencilRadio(event: Event) {
  stencilRadio.value = (event as CustomEvent<{ value: string }>).detail.value;
}

function updateStencilSelect(event: Event) {
  stencilSelect.value = (event as CustomEvent<{ value: string | number }>).detail.value;
}

function updateStencilDate(event: Event) {
  stencilDate.value = (event as CustomEvent<{ value: string }>).detail.value;
}

function updateStencilTime(event: Event) {
  stencilTime.value = (event as CustomEvent<{ value: string }>).detail.value;
}

function updateStencilDateTime(event: Event) {
  stencilDateTime.value =
    (event as CustomEvent<{ value: string | number | undefined }>).detail.value ?? '';
}

function updateStencilTab(event: Event) {
  stencilTab.value = (event as CustomEvent<{ value: string }>).detail.value;
}

function openComparisonDialog(version: 'adapter' | 'stencil') {
  adapterDialogOpen.value = version === 'adapter';
  stencilDialogOpen.value = version === 'stencil';
}

function handleStencilDialogChange(event: Event) {
  stencilDialogOpen.value = (event as CustomEvent<{ open: boolean }>).detail.open;
}

onMounted(() => {
  defineCustomElements();
});
</script>

<template>
  <main class="ui-migration-page">
    <aside class="ui-migration-page__sidebar" aria-label="组件目录">
      <div class="ui-migration-page__sidebar-head">
        <span class="ui-migration-page__eyebrow">DEV ONLY</span>
        <h1>组件迁移对比</h1>
        <p>同一组内容，核对 Vue 适配器与 Custom Element 的属性、插槽和事件。两侧复用同一套组件。</p>
      </div>

      <nav class="ui-migration-page__catalog">
        <section
          v-for="group in groupedComponents"
          :key="group.group"
          class="ui-migration-page__catalog-group"
        >
          <h2>{{ group.group }}</h2>
          <button
            v-for="component in group.items"
            :key="component.id"
            class="ui-migration-page__catalog-item"
            :class="{
              'ui-migration-page__catalog-item--active': selectedComponent.id === component.id,
            }"
            type="button"
            @click="selectedId = component.id"
          >
            <span>{{ component.label }}</span>
            <small
              :class="`ui-migration-page__status ui-migration-page__status--${component.status}`"
            >
              {{ component.status === 'migrated' ? '已迁移' : '宿主组合' }}
            </small>
          </button>
        </section>
      </nav>
    </aside>

    <section class="ui-migration-page__workspace">
      <header class="ui-migration-page__workspace-head">
        <div>
          <span class="ui-migration-page__eyebrow">{{ selectedComponent.group }}</span>
          <h2>{{ selectedComponent.label }}</h2>
          <p>{{ selectedComponent.description }}</p>
        </div>
        <span
          :class="`ui-migration-page__status ui-migration-page__status--${selectedComponent.status}`"
        >
          {{ selectedComponent.status === 'migrated' ? '共享 Custom Element' : '宿主业务组合' }}
        </span>
      </header>

      <div
        v-if="selectedComponent.id === 'state-card'"
        class="ui-migration-page__state-picker"
        role="group"
        aria-label="StateCard 状态"
      >
        <button
          v-for="state in ['loading', 'empty', 'error']"
          :key="state"
          type="button"
          :class="{ active: stateCardState === state }"
          @click="stateCardState = state as typeof stateCardState"
        >
          {{ state }}
        </button>
      </div>

      <div class="ui-migration-page__comparison-grid">
        <article class="ui-migration-page__comparison">
          <header><span>Vue 适配器</span><code>packages/ui-vue/Ui*.vue</code></header>
          <div class="ui-migration-page__stage">
            <template v-if="selectedComponent.id === 'button'">
              <UiButton variant="primary"><template #prefix>+</template>保存更改</UiButton>
            </template>
            <template v-else-if="selectedComponent.id === 'icon-button'">
              <UiIconButton label="添加项目" title="添加项目">+</UiIconButton>
            </template>
            <template v-else-if="selectedComponent.id === 'card'">
              <UiCard class="ui-migration-page__sample-card" padding="md" radius="md">
                <template #header><strong>连接状态</strong></template>
                <span>配置在本地保存。</span>
                <template #footer><small>刚刚更新</small></template>
              </UiCard>
            </template>
            <template v-else-if="selectedComponent.id === 'field'">
              <UiField label="显示名称" required hint="用于组件区域的标题。"
                ><UiInput model-value="工作台"
              /></UiField>
            </template>
            <template v-else-if="selectedComponent.id === 'input'">
              <UiInput v-model="adapterInput" placeholder="输入内容" />
            </template>
            <template v-else-if="selectedComponent.id === 'textarea'">
              <UiTextarea v-model="adapterTextarea" :rows="4" placeholder="输入说明" />
            </template>
            <template v-else-if="selectedComponent.id === 'checkbox'">
              <UiCheckbox v-model="adapterChecked">启用桌面通知</UiCheckbox>
            </template>
            <template v-else-if="selectedComponent.id === 'radio'">
              <div class="ui-migration-page__choice-row">
                <UiRadio v-model="adapterRadio" value="standard" name="adapter-radio">标准</UiRadio
                ><UiRadio v-model="adapterRadio" value="compact" name="adapter-radio">紧凑</UiRadio>
              </div>
            </template>
            <template v-else-if="selectedComponent.id === 'select'">
              <UiSelect v-model="adapterSelect" :options="selectOptions" placeholder="请选择模式" />
            </template>
            <template v-else-if="selectedComponent.id === 'date-picker'">
              <UiDatePicker v-model="adapterDate" />
            </template>
            <template v-else-if="selectedComponent.id === 'time-picker'">
              <UiTimePicker v-model="adapterTime" :minute-step="5" />
            </template>
            <template v-else-if="selectedComponent.id === 'date-time-picker'">
              <UiDateTimePicker v-model="adapterDateTime" value-format="datetime-local" />
            </template>
            <template v-else-if="selectedComponent.id === 'switch'">
              <UiSwitch v-model="adapterSwitch" aria-label="启用自动同步" />
            </template>
            <template v-else-if="selectedComponent.id === 'range'">
              <UiRange
                v-model="adapterRange"
                :min="0"
                :max="100"
                :step="5"
                aria-label="Vue 适配器 范围"
              />
            </template>
            <template v-else-if="selectedComponent.id === 'slider-field'">
              <UiSliderField
                v-model="adapterSlider"
                :min="0"
                :max="100"
                :step="5"
                label="音量"
                unit="%"
              />
            </template>
            <template v-else-if="selectedComponent.id === 'link'"
              ><UiLink href="#">打开设置</UiLink></template
            >
            <template v-else-if="selectedComponent.id === 'panel-header'"
              ><UiPanelHeader title="面板标题" subtitle="副标题"
            /></template>
            <template v-else-if="selectedComponent.id === 'toolbar'"
              ><UiToolbar
                ><template #leading><UiButton size="sm">新增</UiButton></template
                ><UiButton size="sm">刷新</UiButton></UiToolbar
              ></template
            >
            <template v-else-if="selectedComponent.id === 'setting-row'"
              ><UiSettingRow label="自动同步" hint="同步最近配置" value="已开启"
                ><UiSwitch v-model="adapterSwitch" /></UiSettingRow
            ></template>
            <template v-else-if="selectedComponent.id === 'tag-chip'"
              ><UiTagChip label="已连接" color="#10b981" removable
            /></template>
            <template v-else-if="selectedComponent.id === 'file-icon'"
              ><UiFileIcon name="settings.json"
            /></template>
            <template v-else-if="selectedComponent.id === 'file-input'"
              ><div class="ui-migration-page__file-example">
                <UiButton @click="adapterFileInput?.click()">选择 JSON 文件</UiButton
                ><span>{{ adapterFileName }}</span
                ><UiFileInput
                  ref="adapterFileInput"
                  accept=".json"
                  @change="adapterFileName = selectedFileName($event)"
                /></div
            ></template>
            <template v-else-if="selectedComponent.id === 'suggest-input'"
              ><UiSuggestInput
                v-model="adapterSuggest"
                :suggestions="['首页', '设置', '插件']"
                placeholder="搜索页面"
            /></template>
            <template v-else-if="selectedComponent.id === 'color-picker'"
              ><UiColorPicker
                v-model="adapterColor"
                label="主题色"
                :swatches="['#38bdf8', '#10b981', '#f59e0b']"
            /></template>
            <template v-else-if="selectedComponent.id === 'scrollbar'"
              ><UiScrollbar :x="false" :y="true" style="height: 120px"
                ><div style="height: 260px; padding: 8px">滚动区域内容</div></UiScrollbar
              ></template
            >
            <template v-else-if="selectedComponent.id === 'transfer-box'"
              ><UiTransferBox v-model="adapterTransfer" :items="transferItems"
            /></template>
            <template v-else-if="selectedComponent.id === 'tree'"
              ><UiTree
                :nodes="treeNodes"
                v-model:expanded-ids="adapterTreeExpanded"
                :selected-id="adapterSelectedTreeId"
                @select="adapterSelectedTreeId = $event.id"
            /></template>
            <template v-else-if="selectedComponent.id === 'tree-node-item'"
              ><UiTreeNodeItem
                :node="treeNodes[0]"
                :expanded-ids="adapterTreeExpanded"
                :selected-id="adapterSelectedTreeId"
                @toggle="toggleTreeNode('adapter', $event)"
                @select="adapterSelectedTreeId = $event.id"
            /></template>
            <template v-else-if="selectedComponent.id === 'menu'"
              ><UiMenu :visible="adapterMenuVisible" :x="20" :y="20"
                ><UiMenuItem>打开</UiMenuItem><UiMenuDivider /><UiMenuItem disabled
                  >删除</UiMenuItem
                ></UiMenu
              ></template
            >
            <template v-else-if="selectedComponent.id === 'menu-item'"
              ><UiMenuItem>菜单操作</UiMenuItem></template
            >
            <template v-else-if="selectedComponent.id === 'menu-divider'"
              ><UiMenuDivider
            /></template>
            <template v-else-if="selectedComponent.id === 'disclosure'"
              ><UiDisclosure v-model:open="adapterDisclosureOpen" title="高级选项"
                >展开内容</UiDisclosure
              ></template
            >
            <template v-else-if="selectedComponent.id === 'popup-surface'"
              ><UiPopupSurface v-model="adapterPopupOpen" variant="floating" :teleported="false"
                >浮层内容</UiPopupSurface
              ></template
            >
            <template v-else-if="selectedComponent.id === 'tooltip'"
              ><UiTooltip content="提示内容"
                ><UiButton size="sm">悬停查看</UiButton></UiTooltip
              ></template
            >
            <template v-else-if="selectedComponent.id === 'font-picker'"
              ><UiFontPicker v-model="adapterFont" :options="fontOptions"
            /></template>
            <template v-else-if="selectedComponent.id === 'personalization-config'"
              ><UiPersonalizationConfig :visible="adapterPersonalizationVisible" title="个性化配置"
            /></template>
            <template v-else-if="selectedComponent.id === 'tabs'">
              <UiTabs v-model="adapterTab" :items="tabs" />
            </template>
            <template v-else-if="selectedComponent.id === 'empty-state'">
              <UiEmptyState title="暂无组件" description="从左侧选择一个组件开始对比。"
                ><UiButton size="sm">创建组件</UiButton></UiEmptyState
              >
            </template>
            <template v-else-if="selectedComponent.id === 'dialog'">
              <div class="ui-migration-page__dialog-trigger">
                <span>Vue 适配器 弹窗</span>
                <UiButton variant="secondary" @click="openComparisonDialog('adapter')"
                  >打开弹窗</UiButton
                >
              </div>
            </template>
            <template v-else-if="selectedComponent.id === 'drawer'">
              <div class="ui-migration-page__dialog-trigger">
                <span>Vue 适配器 抽屉</span
                ><UiButton variant="secondary" @click="adapterDrawerOpen = true">打开抽屉</UiButton>
              </div>
            </template>
            <template v-else-if="selectedComponent.id === 'state-card'">
              <UiStateCard
                class="ui-migration-page__state-card"
                :state="stateCardState"
                title="首页布局加载中"
                description="正在恢复桌面工作台布局。"
              />
            </template>
            <template v-else>
              <div class="ui-migration-page__sample-pending">
                <strong>{{ selectedComponent.label }}</strong>
                <span>未配置适配器示例</span>
              </div>
            </template>
          </div>
        </article>

        <article class="ui-migration-page__comparison">
          <header><span>Custom Element</span><code>packages/ui-core/gt-*</code></header>
          <div class="ui-migration-page__stage">
            <template v-if="selectedComponent.id === 'button'">
              <gt-button variant="primary"><span slot="prefix">+</span>保存更改</gt-button>
            </template>
            <template v-else-if="selectedComponent.id === 'icon-button'">
              <gt-icon-button label="添加项目" title="添加项目">+</gt-icon-button>
            </template>
            <template v-else-if="selectedComponent.id === 'card'">
              <gt-card class="ui-migration-page__sample-card" padding="md" radius="md"
                ><strong slot="header">连接状态</strong><span>配置在本地保存。</span
                ><small slot="footer">刚刚更新</small></gt-card
              >
            </template>
            <template v-else-if="selectedComponent.id === 'field'">
              <gt-field label="显示名称" required hint="用于组件区域的标题。"
                ><gt-input value="工作台"
              /></gt-field>
            </template>
            <template v-else-if="selectedComponent.id === 'input'">
              <gt-input
                :value="stencilInput"
                placeholder="输入内容"
                @gt-input="updateStencilText('input', $event)"
              />
            </template>
            <template v-else-if="selectedComponent.id === 'textarea'">
              <gt-textarea
                :value="stencilTextarea"
                :rows="4"
                placeholder="输入说明"
                @gt-input="updateStencilText('textarea', $event)"
              />
            </template>
            <template v-else-if="selectedComponent.id === 'checkbox'">
              <gt-checkbox
                :checked="stencilChecked"
                @gt-change="updateStencilChecked('checkbox', $event)"
                >启用桌面通知</gt-checkbox
              >
            </template>
            <template v-else-if="selectedComponent.id === 'radio'">
              <div class="ui-migration-page__choice-row">
                <gt-radio
                  value="standard"
                  :checked="stencilRadio === 'standard'"
                  name="stencil-radio"
                  @gt-change="updateStencilRadio"
                  >标准</gt-radio
                ><gt-radio
                  value="compact"
                  :checked="stencilRadio === 'compact'"
                  name="stencil-radio"
                  @gt-change="updateStencilRadio"
                  >紧凑</gt-radio
                >
              </div>
            </template>
            <template v-else-if="selectedComponent.id === 'select'">
              <gt-select
                :value="stencilSelect"
                :options="selectOptions"
                placeholder="请选择模式"
                @gt-change="updateStencilSelect"
              />
            </template>
            <template v-else-if="selectedComponent.id === 'date-picker'">
              <gt-date-picker :value="stencilDate" @gt-change="updateStencilDate" />
            </template>
            <template v-else-if="selectedComponent.id === 'time-picker'">
              <gt-time-picker
                :value="stencilTime"
                :minute-step="5"
                @gt-change="updateStencilTime"
              />
            </template>
            <template v-else-if="selectedComponent.id === 'date-time-picker'">
              <gt-date-time-picker
                :value="stencilDateTime"
                value-format="datetime-local"
                @gt-change="updateStencilDateTime"
              />
            </template>
            <template v-else-if="selectedComponent.id === 'switch'">
              <gt-switch
                :checked="stencilSwitch"
                aria-label="启用自动同步"
                @gt-change="updateStencilChecked('switch', $event)"
              />
            </template>
            <template v-else-if="selectedComponent.id === 'range'">
              <gt-range
                :value="stencilRange"
                min="0"
                max="100"
                step="5"
                aria-label="Stencil 范围"
                @gt-change="stencilRange = $event.detail.value"
              />
            </template>
            <template v-else-if="selectedComponent.id === 'tabs'">
              <gt-tabs :value="stencilTab" :items="stencilTabs" @gt-change="updateStencilTab" />
            </template>
            <template v-else-if="selectedComponent.id === 'empty-state'">
              <gt-empty-state title="暂无组件" description="从左侧选择一个组件开始对比。"
                ><gt-button size="sm">创建组件</gt-button></gt-empty-state
              >
            </template>
            <template v-else-if="selectedComponent.id === 'dialog'">
              <div class="ui-migration-page__dialog-trigger">
                <span>Custom Element 弹窗</span>
                <gt-button variant="secondary" @gt-click="openComparisonDialog('stencil')"
                  >打开弹窗</gt-button
                >
              </div>
            </template>
            <template v-else-if="selectedComponent.id === 'drawer'">
              <div class="ui-migration-page__dialog-trigger">
                <span>Custom Element 抽屉</span
                ><gt-button variant="secondary" @gt-click="stencilDrawerOpen = true"
                  >打开抽屉</gt-button
                >
              </div>
            </template>
            <template v-else-if="selectedComponent.id === 'menu'"
              ><gt-menu visible :x="20" :y="20"
                ><gt-menu-item>打开</gt-menu-item><gt-menu-divider /><gt-menu-item disabled
                  >删除</gt-menu-item
                ></gt-menu
              ></template
            >
            <template v-else-if="selectedComponent.id === 'menu-item'"
              ><gt-menu-item>菜单操作</gt-menu-item></template
            >
            <template v-else-if="selectedComponent.id === 'menu-divider'"
              ><gt-menu-divider
            /></template>
            <template v-else-if="selectedComponent.id === 'disclosure'"
              ><gt-disclosure title="高级选项" open>展开内容</gt-disclosure></template
            >
            <template v-else-if="selectedComponent.id === 'popup-surface'"
              ><gt-popup-surface model-value variant="floating" :teleported="false"
                >浮层内容</gt-popup-surface
              ></template
            >
            <template v-else-if="selectedComponent.id === 'tooltip'"
              ><gt-tooltip content="提示内容"
                ><gt-button size="sm">悬停查看</gt-button></gt-tooltip
              ></template
            >
            <template v-else-if="selectedComponent.id === 'slider-field'"
              ><gt-slider-field
                :value="stencilSlider"
                @gt-change="stencilSlider = $event.detail.value"
                min="0"
                max="100"
                step="5"
                label="音量"
                unit="%"
            /></template>
            <template v-else-if="selectedComponent.id === 'scrollbar'"
              ><gt-scrollbar x="false" y style="height: 120px"
                ><div style="height: 260px; padding: 8px">滚动区域内容</div></gt-scrollbar
              ></template
            >
            <template v-else-if="selectedComponent.id === 'panel-header'"
              ><gt-panel-header heading="面板标题" subtitle="副标题"
            /></template>
            <template v-else-if="selectedComponent.id === 'toolbar'"
              ><gt-toolbar
                ><span slot="leading"><gt-button size="sm">新增</gt-button></span
                ><gt-button size="sm">刷新</gt-button></gt-toolbar
              ></template
            >
            <template v-else-if="selectedComponent.id === 'setting-row'"
              ><gt-setting-row label="自动同步" hint="同步最近配置" value="已开启"
                ><gt-switch
                  :checked="stencilSwitch"
                  @gt-change="updateStencilChecked('switch', $event)" /></gt-setting-row
            ></template>
            <template v-else-if="selectedComponent.id === 'tag-chip'"
              ><gt-tag-chip label="已连接" color="#10b981" removable
            /></template>
            <template v-else-if="selectedComponent.id === 'link'"
              ><gt-link href="#">打开设置</gt-link></template
            >
            <template v-else-if="selectedComponent.id === 'transfer-box'"
              ><gt-transfer-box
                :items.prop="transferItems"
                :modelValue.prop="stencilTransfer"
                @gt-change="stencilTransfer = $event.detail.value"
            /></template>
            <template v-else-if="selectedComponent.id === 'tree'"
              ><gt-tree
                :nodes.prop="treeNodes"
                :expandedIds.prop="stencilTreeExpanded"
                :selected-id="stencilSelectedTreeId"
                @gt-expanded-change="stencilTreeExpanded = $event.detail.value"
                @gt-select="stencilSelectedTreeId = $event.detail.node.id"
            /></template>
            <template v-else-if="selectedComponent.id === 'file-icon'"
              ><gt-file-icon name="settings.json"
            /></template>
            <template v-else-if="selectedComponent.id === 'file-input'"
              ><div class="ui-migration-page__file-example">
                <gt-button @gt-click="stencilFileInput?.open()">选择 JSON 文件</gt-button
                ><span>{{ stencilFileName }}</span
                ><gt-file-input
                  ref="stencilFileInput"
                  accept=".json"
                  @gt-change="stencilFileName = selectedFileName($event.detail.event)"
                /></div
            ></template>
            <template v-else-if="selectedComponent.id === 'suggest-input'"
              ><gt-suggest-input
                :value="stencilSuggest"
                :suggestions.prop="['首页', '设置', '插件']"
                placeholder="搜索页面"
                @gt-input="stencilSuggest = $event.detail.value"
                @gt-select="stencilSuggest = $event.detail.value"
            /></template>
            <template v-else-if="selectedComponent.id === 'color-picker'"
              ><gt-color-picker
                :value="stencilColor"
                label="主题色"
                :swatches.prop="['#38bdf8', '#10b981', '#f59e0b']"
                @gt-change="stencilColor = $event.detail.value"
            /></template>
            <template v-else-if="selectedComponent.id === 'tree-node-item'"
              ><gt-tree-node-item
                :node.prop="treeNodes[0]"
                :expandedIds.prop="stencilTreeExpanded"
                :selected-id="stencilSelectedTreeId"
                @gt-toggle="toggleTreeNode('stencil', $event.detail.node)"
                @gt-select="stencilSelectedTreeId = $event.detail.node.id"
            /></template>
            <template v-else-if="selectedComponent.id === 'font-picker'"
              ><gt-font-picker
                :value="stencilFont"
                :options.prop="fontOptions"
                @gt-change="stencilFont = $event.detail.value"
            /></template>
            <template v-else-if="selectedComponent.id === 'personalization-config'"
              ><div class="ui-migration-page__sample-pending">
                <strong>宿主业务组合</strong
                ><span
                  >PersonalizationConfig
                  组合文件选择、字体、颜色和布局设置，由宿主保留；没有对应的通用
                  gt-personalization-config。</span
                >
              </div></template
            >
            <template v-else-if="selectedComponent.id === 'state-card'">
              <gt-state-card
                class="ui-migration-page__state-card"
                :state="stateCardState"
                title="首页布局加载中"
                description="正在恢复桌面工作台布局。"
              />
            </template>
            <template v-else>
              <div class="ui-migration-page__sample-pending">
                <strong>{{ selectedComponent.label }}</strong>
                <span>未配置 Custom Element 示例</span>
              </div>
            </template>
          </div>
        </article>
      </div>
    </section>

    <UiDrawer v-model="adapterDrawerOpen" width="360px" aria-label="Vue 适配器 Drawer 对比">
      <template #header><strong>Vue 适配器 Drawer</strong></template>
      <p>这是 Vue 适配器调用共享 Drawer 的示例。</p>
    </UiDrawer>

    <UiDialog
      v-model="adapterDialogOpen"
      class="ui-migration-dialog"
      width="420px"
      max-width="420px"
      aria-label="Vue 适配器 Dialog 对比"
    >
      <template #header>
        <div class="ui-migration-dialog__header">
          <h3>Dialog 对比</h3>
          <UiIconButton title="关闭" size="md" variant="ghost" @click="adapterDialogOpen = false"
            >✕</UiIconButton
          >
        </div>
      </template>
      <div class="ui-migration-dialog__body">
        <UiField label="弹窗内容" for="adapter-dialog-input">
          <UiInput id="adapter-dialog-input" model-value="Vue 适配器 Dialog" />
        </UiField>
        <p>检查标题、内容区间距、遮罩和关闭行为。</p>
      </div>
      <template #footer>
        <div class="ui-migration-dialog__footer">
          <UiButton variant="secondary" @click="adapterDialogOpen = false">取消</UiButton>
          <UiButton variant="primary" @click="adapterDialogOpen = false">确认</UiButton>
        </div>
      </template>
    </UiDialog>

    <gt-dialog
      :open="stencilDialogOpen"
      class="ui-migration-dialog"
      style="--gt-dialog-width: 420px"
      aria-label="Stencil Dialog 对比"
      @gt-open-change="handleStencilDialogChange"
    >
      <div slot="header" class="ui-migration-dialog__header">
        <h3>Dialog 对比</h3>
        <gt-icon-button title="关闭" size="md" variant="ghost" @gt-click="stencilDialogOpen = false"
          >✕</gt-icon-button
        >
      </div>
      <div class="ui-migration-dialog__body">
        <gt-field label="弹窗内容" for="stencil-dialog-input">
          <gt-input id="stencil-dialog-input" value="Stencil Dialog" />
        </gt-field>
        <p>检查标题、内容区间距、遮罩和关闭行为。</p>
      </div>
      <div slot="footer" class="ui-migration-dialog__footer">
        <gt-button variant="secondary" @gt-click="stencilDialogOpen = false">取消</gt-button>
        <gt-button variant="primary" @gt-click="stencilDialogOpen = false">确认</gt-button>
      </div>
    </gt-dialog>
    <gt-drawer
      :open="stencilDrawerOpen"
      width="360px"
      aria-label="Stencil Drawer 对比"
      @gt-open-change="stencilDrawerOpen = $event.detail.open"
    >
      <div slot="header"><strong>Stencil Drawer</strong></div>
      <p>这是直接调用 Custom Element Drawer 的示例。</p>
    </gt-drawer>
  </main>
</template>

<style lang="scss" scoped>
.ui-migration-page {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: 236px minmax(0, 1fr);
  background: var(--ui-surface-base);
  color: var(--ui-text-primary);
}
.ui-migration-page__sidebar {
  display: flex;
  min-height: 0;
  flex-direction: column;
  border-right: var(--ui-border-width-thin) solid var(--ui-border-subtle);
  background: var(--ui-surface-panel);
}
.ui-migration-page__sidebar-head {
  padding: 24px 20px 18px;
  border-bottom: var(--ui-border-width-thin) solid var(--ui-border-subtle);
}
.ui-migration-page__eyebrow {
  display: block;
  color: var(--ui-text-subtle);
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.ui-migration-page h1,
.ui-migration-page h2,
.ui-migration-page p {
  margin: 0;
}
.ui-migration-page h1 {
  margin-top: 8px;
  font-size: 1.05rem;
}
.ui-migration-page__sidebar-head p,
.ui-migration-page__workspace-head p {
  margin-top: 8px;
  color: var(--ui-text-muted);
  font-size: 0.8rem;
  line-height: 1.55;
}
.ui-migration-page__catalog {
  overflow-y: auto;
  padding: 14px 10px 20px;
}
.ui-migration-page__catalog-group + .ui-migration-page__catalog-group {
  margin-top: 18px;
}
.ui-migration-page__catalog-group h2 {
  margin: 0 8px 6px;
  color: var(--ui-text-subtle);
  font-size: 0.72rem;
  font-weight: 700;
}
.ui-migration-page__catalog-item {
  display: flex;
  width: 100%;
  min-height: 34px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--ui-radius-sm);
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
  font: inherit;
  font-size: 0.82rem;
  text-align: left;
}
.ui-migration-page__catalog-item:hover {
  background: var(--ui-surface-panel-muted);
  color: var(--ui-text-primary);
}
.ui-migration-page__catalog-item--active {
  background: color-mix(in srgb, var(--gt-color-primary) 13%, transparent);
  color: var(--ui-text-primary);
}
.ui-migration-page__status {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  padding: 2px 6px;
  border-radius: var(--ui-radius-full);
  font-size: 0.67rem;
  font-weight: 700;
  white-space: nowrap;
}
.ui-migration-page__status--migrated {
  background: rgba(16, 185, 129, 0.14);
  color: #047857;
}
.ui-migration-page__status--composition {
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
}
.ui-migration-page__workspace {
  min-width: 0;
  overflow: auto;
  padding: 28px 32px 32px;
}
.ui-migration-page__workspace-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  padding-bottom: 20px;
  border-bottom: var(--ui-border-width-thin) solid var(--ui-border-subtle);
}
.ui-migration-page__workspace-head h2 {
  margin-top: 5px;
  font-size: 1.35rem;
}
.ui-migration-page__state-picker {
  display: flex;
  gap: 6px;
  margin-top: 18px;
}
.ui-migration-page__state-picker button {
  min-height: 30px;
  padding: 0 10px;
  border: var(--ui-border-width-thin) solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel);
  color: var(--ui-text-muted);
  cursor: pointer;
  font: inherit;
  font-size: 0.76rem;
}
.ui-migration-page__state-picker button.active {
  border-color: var(--gt-color-primary);
  background: color-mix(in srgb, var(--gt-color-primary) 12%, transparent);
  color: var(--ui-text-primary);
}
.ui-migration-page__comparison-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
  margin-top: 22px;
}
.ui-migration-page__comparison {
  min-width: 0;
  border: var(--ui-border-width-thin) solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel);
  overflow: hidden;
}
.ui-migration-page__comparison > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 14px;
  border-bottom: var(--ui-border-width-thin) solid var(--ui-border-subtle);
  background: var(--ui-surface-panel-muted);
}
.ui-migration-page__comparison > header span {
  font-size: 0.84rem;
  font-weight: 700;
}
.ui-migration-page__comparison code {
  color: var(--ui-text-subtle);
  font-size: 0.68rem;
}
.ui-migration-page__stage {
  display: flex;
  min-height: 280px;
  align-items: center;
  justify-content: center;
  padding: 28px;
  box-sizing: border-box;
}
.ui-migration-page__stage > :is(gt-input),
.ui-migration-page__stage > gt-input,
.ui-migration-page__stage > :is(gt-textarea),
.ui-migration-page__stage > gt-textarea,
.ui-migration-page__stage > :is(gt-tabs),
.ui-migration-page__stage > gt-tabs,
.ui-migration-page__sample-card {
  width: min(100%, 380px);
}
.ui-migration-page__stage > :is(gt-field),
.ui-migration-page__stage > gt-field,
.ui-migration-page__stage > :is(gt-select),
.ui-migration-page__stage > gt-select {
  width: min(100%, 380px);
}
.ui-migration-page__file-example {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.ui-migration-page__choice-row {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}
.ui-migration-page__state-card {
  --gt-state-card-padding: 24px;
  --gt-state-card-radius: var(--ui-radius-md);
  --gt-state-card-shadow: var(--ui-card-shadow);
  width: min(100%, 360px);
}
.ui-migration-page__dialog-trigger {
  display: flex;
  width: min(100%, 260px);
  flex-direction: column;
  align-items: center;
  gap: 12px;
  color: var(--ui-text-muted);
  font-size: 0.82rem;
}
.ui-migration-page__dialog-trigger > :is(gt-button),
.ui-migration-page__dialog-trigger > gt-button {
  width: 100%;
}
.ui-migration-page__composition {
  display: flex;
  width: min(100%, 320px);
  flex-direction: column;
  gap: 8px;
  padding: 18px;
  border: var(--ui-border-width-thin) dashed var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  color: var(--ui-text-muted);
  text-align: center;
}
.ui-migration-page__composition strong {
  color: var(--ui-text-primary);
  font-size: 0.86rem;
}
.ui-migration-page__composition span {
  font-size: 0.76rem;
  line-height: 1.5;
}
.ui-migration-page__sample-pending {
  display: flex;
  width: min(100%, 320px);
  min-height: 92px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: var(--ui-border-width-thin) dashed var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  color: var(--ui-text-muted);
  text-align: center;
}
.ui-migration-page__sample-pending strong {
  color: var(--ui-text-primary);
  font-size: 0.9rem;
}
.ui-migration-page__sample-pending span {
  font-size: 0.76rem;
}
.ui-migration-dialog__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 24px;
  border-bottom: var(--ui-border-width-thin) solid var(--ui-dialog-header-border);
}
.ui-migration-dialog__header h3 {
  margin: 0;
  color: var(--ui-text-primary);
  font-size: 1.05rem;
  font-weight: 700;
}
.ui-migration-dialog__body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px;
}
.ui-migration-dialog__body p {
  margin: 0;
  color: var(--ui-text-muted);
  font-size: 0.82rem;
  line-height: 1.5;
}
.ui-migration-dialog__footer {
  display: flex;
  gap: 12px;
  justify-content: flex-end;
  padding: 16px 24px;
  border-top: var(--ui-border-width-thin) solid var(--ui-dialog-footer-border);
}
.ui-migration-dialog__footer > :is(gt-button),
.ui-migration-dialog__footer > gt-button {
  min-width: 96px;
}
:global([data-gt-overlay='dialog'] [part='header']:not(:empty)),
:global([data-gt-overlay='dialog'] [part='footer']:not(:empty)) {
  padding: 0;
}
@media (max-width: 920px) {
  .ui-migration-page {
    grid-template-columns: 190px minmax(0, 1fr);
  }
  .ui-migration-page__workspace {
    padding: 22px;
  }
  .ui-migration-page__comparison-grid {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 640px) {
  .ui-migration-page {
    display: block;
    overflow: auto;
  }
  .ui-migration-page__sidebar {
    border-right: 0;
    border-bottom: var(--ui-border-width-thin) solid var(--ui-border-subtle);
  }
  .ui-migration-page__catalog {
    display: flex;
    gap: 12px;
    padding: 10px;
    overflow-x: auto;
  }
  .ui-migration-page__catalog-group {
    min-width: 134px;
  }
  .ui-migration-page__catalog-group + .ui-migration-page__catalog-group {
    margin-top: 0;
  }
  .ui-migration-page__workspace {
    padding: 18px;
    overflow: visible;
  }
  .ui-migration-page__workspace-head {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
