<script lang="ts" setup>
import { computed, ref } from 'vue';
import type { DesktopRule } from '@/contracts/desktop_widgets';
import UiButton from '../../components/ui/UiButton.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import { useDesktopPanel, revisionOf } from './useDesktopPanel';

const { snapshot, apply, ask, readonly, selected, tab } = useDesktopPanel();
const boxes = computed(
  () =>
    snapshot.value?.cards
      .filter((row) => row.card.kind === 'desktop')
      .map(({ card }) => ({ label: card.title, value: card.id })) ?? []
);
const names = computed(() => new Map(boxes.value.map((b) => [b.value, b.label])));
const draft = ref<DesktopRule>();
const index = ref(-1);
const original = ref<{ generation: number; rules: string }>();
function edit(i: number) {
  const s = snapshot.value!;
  original.value = { generation: s.generation, rules: JSON.stringify(s.rules) };
  index.value = i;
  draft.value =
    i >= 0
      ? { ...s.rules[i] }
      : {
          title: '',
          pattern: '*',
          suffix: '*',
          enabled: true,
          target:
            boxes.value.find((b) => b.value === selected.value)?.value ??
            boxes.value[0]?.value ??
            0,
        };
}
const stale = computed(
  () =>
    original.value?.generation !== snapshot.value?.generation ||
    original.value?.rules !== JSON.stringify(snapshot.value?.rules)
);
const issue = computed(() => {
  const d = draft.value;
  if (!d) return '';
  if (stale.value) return '规则列表已变化，请关闭并重新编辑规则。';
  if (d.target && !names.value.has(d.target)) return '原收纳盒已移除，请重新选择目标。';
  if (!d.title.trim() || !d.pattern.trim() || !d.suffix.trim() || !d.target)
    return '请填写名称、文件名条件、后缀和目标。';
  if ([...d.title].length > 24 || [...d.pattern].length > 96 || [...d.suffix].length > 256)
    return '名称、文件名和后缀分别最多 24、96 和 256 个字符。';
  if (/[\\/:]/.test(d.pattern)) return '文件名条件不能包含路径。';
  if (
    d.suffix
      .split(/[;,；，]/)
      .some((part) => !part.trim() || (!['*', '\\'].includes(part.trim()) && /[\\/:*?]/.test(part)))
  )
    return '请用分号分隔后缀，目录使用单个反斜杠。';
  return '';
});
async function save() {
  const r = draft.value;
  if (!r || !snapshot.value || issue.value) return;
  if (
    await apply(
      { key: 'save-rule', value: index.value, rule: { ...r } },
      revisionOf(snapshot.value)
    )
  )
    draft.value = undefined;
}
</script>
<template>
  <div v-if="snapshot" class="dw-section">
    <div class="dw-subhead">
      <div>
        <h2>整理规则</h2>
        <p>手动归属优先。其余项目按从上到下首条命中的规则收纳。</p>
      </div>
      <div class="dw-tools">
        <UiButton size="sm" :disabled="readonly" @click="apply({ key: 'import-rules' })"
          >导入</UiButton
        >
        <UiButton
          size="sm"
          :disabled="readonly || !snapshot.rules.length"
          @click="apply({ key: 'export-rules' })"
          >导出</UiButton
        >
        <UiButton
          size="sm"
          variant="primary"
          :disabled="readonly || !boxes.length || snapshot.rules.length >= 48"
          @click="edit(-1)"
          >新增规则</UiButton
        >
      </div>
    </div>
    <div v-if="!snapshot.rules.length" class="dw-empty">
      <h3>{{ boxes.length ? '还没有规则' : '先添加收纳盒' }}</h3>
      <p>可以一次创建快捷方式、目录、文档、图片、压缩包等分类，也可以自己编写规则。</p>
      <div class="dw-tools">
        <UiButton variant="primary" :disabled="readonly" @click="apply({ key: 'presets' })"
          >按类型整理</UiButton
        >
        <UiButton v-if="!boxes.length" @click="tab = 'cards'">返回我的组件</UiButton>
      </div>
    </div>
    <div class="dw-group" v-else>
      <div v-for="(r, i) in snapshot.rules" :key="i" class="dw-rule">
        <UiSwitch
          :model-value="r.enabled"
          :aria-label="'启用规则 ' + r.title"
          :disabled="readonly"
          @update:model-value="apply({ key: 'rule-enabled', value: i })"
        />
        <div class="dw-truncate" :class="{ 'dw-muted': !r.enabled }">
          <strong>{{ r.title }}</strong><small :title="r.pattern + ' ' + r.suffix"
            >{{ r.pattern === '*' ? '任意文件名' : r.pattern }} · {{ r.suffix }}</small
          >
        </div>
        <div class="dw-target">{{ names.get(r.target) }}</div>
        <div class="dw-tools">
          <UiButton
            size="sm"
            variant="ghost"
            :disabled="readonly || !i"
            @click="apply({ key: 'rule-up', value: i })"
            >上移</UiButton
          >
          <UiButton
            size="sm"
            variant="ghost"
            :disabled="readonly || i === snapshot.rules.length - 1"
            @click="apply({ key: 'rule-down', value: i })"
            >下移</UiButton
          >
          <UiButton size="sm" :disabled="readonly" @click="edit(i)">编辑</UiButton>
          <button
            class="dw-link danger"
            :disabled="readonly"
            @click="
              ask(
                { key: 'delete-rule', value: i },
                '删除规则“' + r.title + '”？',
                '将重新计算归属，原始文件位置不变。',
                '删除规则'
              )
            "
          >
            删除
          </button>
        </div>
      </div>
    </div>
    <div class="dw-row">
      <div>
        <strong>收纳未匹配的项目</strong>
        <p>关闭后，未匹配的图标留在桌面。</p>
      </div>
      <UiSwitch
        :disabled="readonly"
        aria-label="收纳未匹配的项目"
        :model-value="snapshot.options.collectUnmatched"
        @update:model-value="apply({ key: 'collect' })"
      />
    </div>
    <div class="dw-row">
      <div>
        <strong>手动归属 · {{ snapshot.pins }} 项</strong>
        <p>手动收纳或移回桌面的图标会保留自己的位置。</p>
      </div>
      <UiButton
        size="sm"
        :disabled="readonly || !snapshot.pins"
        @click="
          ask(
            { key: 'clear-pins' },
            '清除所有手动归属？',
            '这些图标将重新按整理规则分组，原始路径不变。',
            '清除归属'
          )
        "
        >清除手动归属</UiButton
      >
    </div>
    <UiDialog
      v-if="draft"
      :model-value="true"
      :width="480"
      max-width="92vw"
      :close-on-mask="false"
      aria-label="编辑整理规则"
      @update:model-value="draft = undefined"
    >
      <template #header
        ><div class="dw-dialog-head">{{ index < 0 ? '新增规则' : '编辑规则' }}</div></template
      >
      <div class="dw-dialog-body dw-fields">
        <label
          >名称<UiInput v-model="draft.title" aria-label="规则名称" placeholder="例如，项目文档"
        /></label>
        <label
          >文件名条件<UiInput
            v-model="draft.pattern"
            aria-label="文件名条件"
            placeholder="例如，项目*"
          /><small>* 匹配任意字符，? 匹配单个字符。</small></label
        >
        <label
          >文件后缀<UiInput
            v-model="draft.suffix"
            aria-label="文件后缀"
            placeholder=".pdf;.docx"
          /><small>多个后缀用分号分隔。全部填 *，文件夹填反斜杠。</small></label
        >
        <label
          >目标收纳盒<UiSelect :options="boxes" v-model="draft.target" aria-label="目标收纳盒"
        /></label>
        <p v-if="issue">{{ issue }}</p>
      </div>
      <template #footer
        ><div class="dw-dialog-actions">
          <UiButton variant="ghost" @click="draft = undefined">取消</UiButton
          ><UiButton variant="primary" :disabled="!!issue || readonly" @click="save"
            >保存规则</UiButton
          >
        </div></template
      >
    </UiDialog>
  </div>
</template>
