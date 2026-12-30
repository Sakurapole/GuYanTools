<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { DesktopCard, DesktopItem } from '@/contracts/desktop_widgets';
import UiButton from '../../components/ui/UiButton.vue';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import { useDesktopPanel, revisionOf, panelError } from './useDesktopPanel';
const props = defineProps<{ card: DesktopCard }>();
const emit = defineEmits<{ close: [] }>();
const { snapshot, apply, readonly } = useDesktopPanel();
const query = ref(''),
  offset = ref(0),
  rows = ref<DesktopItem[]>([]),
  total = ref(0);
const changes = ref(new Map<string, boolean>());
const base = ref(revisionOf(snapshot.value!));
const stale = computed(
  () =>
    base.value.revision !== snapshot.value?.revision ||
    base.value.generation !== snapshot.value.generation
);
const error = ref(''),
  busy = ref(false);
let version = 0;
let timer: number | undefined;
const targets = computed(
  () => new Map(snapshot.value?.cards.map(({ card }) => [card.id, card.title]))
);
function markPage(include: boolean) {
  for (const row of rows.value) mark(row, include);
}
function mark(item: DesktopItem, value: boolean) {
  if (value === (item.pin === props.card.id)) changes.value.delete(item.key);
  else changes.value.set(item.key, value);
}
async function load() {
  const request = ++version;
  busy.value = true;
  error.value = '';
  try {
    const result = await window.pluginHostApi!.desktopControl({
      op: 'items',
      ...base.value,
      offset: offset.value,
      search: query.value,
    });
    if (version !== request) return;
    rows.value = result.rows;
    total.value = result.total;
  } catch (e) {
    if (version === request) error.value = panelError(e);
  } finally {
    if (version === request) busy.value = false;
  }
}
function reload() {
  changes.value.clear();
  base.value = revisionOf(snapshot.value!);
  offset.value = 0;
  void load();
}
watch(query, () => {
  version++;
  busy.value = true;
  window.clearTimeout(timer);
  offset.value = 0;
  timer = window.setTimeout(load, 160);
});
function page(delta: number) {
  offset.value = Math.max(0, offset.value + delta);
  void load();
}
onBeforeUnmount(() => {
  version++;
  window.clearTimeout(timer);
});
void load();
async function save() {
  if (
    await apply(
      { key: 'assign-items', card: props.card.id, choices: Object.fromEntries(changes.value) },
      base.value
    )
  )
    emit('close');
}
</script>
<template>
  <UiDialog
    :model-value="true"
    :width="600"
    max-width="94vw"
    :close-on-mask="false"
    aria-label="选择桌面项目"
    @update:model-value="emit('close')"
  >
    <template #header
      ><div class="dw-dialog-head">选择桌面项目 · {{ card.title }}</div></template
    >
    <div class="dw-dialog-body">
      <UiInput v-model="query" aria-label="筛选桌面项目" placeholder="搜索文件或快捷方式" />
      <p>勾选后手动归入此盒。取消勾选会恢复按规则分组。</p>
      <div class="dw-tools">
        <UiButton size="sm" :disabled="busy || stale" @click="markPage(true)">全选本页</UiButton>
        <UiButton size="sm" :disabled="busy || stale" @click="markPage(false)">取消本页</UiButton>
        <span>共 {{ total }} 项</span>
      </div>
      <p v-if="stale || error" class="dw-warn">
        {{ error || '桌面已变化，请重新载入。'
        }}<UiButton size="sm" @click="reload">重新载入</UiButton>
      </p>
      <div v-else class="dw-picker-list">
        <p v-if="busy">正在读取…</p>
        <p v-else-if="!rows.length">没有匹配项目。</p>
        <div v-for="row in rows" :key="row.key" class="dw-picker-row">
          <UiCheckbox
            :model-value="changes.get(row.key) ?? row.pin === card.id"
            :disabled="busy"
            @update:model-value="mark(row, $event)"
            >{{ row.name }}</UiCheckbox
          >
          <small
            >{{ row.shared ? '公共 · ' : '' }}{{ targets.get(row.target) || '桌面'
            }}{{ row.pin ? ' · 手动' : '' }}</small
          >
        </div>
      </div>
      <div v-if="offset || total > rows.length" class="dw-tools">
        <UiButton size="sm" :disabled="offset === 0 || busy" @click="page(-96)">上一页</UiButton>
        <span>{{ offset + 1 }}–{{ offset + rows.length }}</span>
        <UiButton
          size="sm"
          :disabled="offset + rows.length >= total || busy"
          @click="page(rows.length)"
          >下一页</UiButton
        >
      </div>
    </div>
    <template #footer
      ><div class="dw-dialog-actions">
        <span v-if="changes.size > 512">一次最多调整 512 项</span>
        <UiButton variant="ghost" @click="emit('close')">取消</UiButton>
        <UiButton
          variant="primary"
          :disabled="readonly || busy || stale || !changes.size || changes.size > 512"
          @click="save"
          >应用分组 ({{ changes.size }})</UiButton
        >
      </div></template
    >
  </UiDialog>
</template>
