<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { DesktopTransfer } from '@/contracts/desktop_widgets';
import UiButton from '../../components/ui/UiButton.vue';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import { useDesktopPanel, revisionOf, panelError } from './useDesktopPanel';
const { snapshot, apply, ask, readonly, error } = useDesktopPanel();
const rows = ref<DesktopTransfer[]>([]);
const offset = ref(0),
  loading = ref(false);
const move = computed(() => snapshot.value?.transfer);
const days = Array.from({ length: 30 }, (_, i) => ({ label: i + 1 + ' 天', value: i + 1 }));
let sequence = 0;
watch(
  [() => snapshot.value?.revision, offset],
  async () => {
    const ticket = ++sequence;
    const s = snapshot.value;
    if (!s || !s.transfer.total) {
      rows.value = [];
      offset.value = 0;
      loading.value = false;
      return;
    }
    if (offset.value >= s.transfer.total) {
      offset.value = 0;
      return;
    }
    loading.value = true;
    try {
      const page = await window.pluginHostApi!.desktopControl({
        op: 'transfers',
        ...revisionOf(s),
        offset: offset.value,
      });
      if (sequence === ticket) rows.value = page.rows;
    } catch (e) {
      if (ticket === sequence) {
        rows.value = [];
        error.value = panelError(e);
      }
    } finally {
      if (ticket === sequence) loading.value = false;
    }
  },
  { immediate: true }
);
onBeforeUnmount(() => sequence++);
</script>
<template>
  <div v-if="snapshot && move" class="dw-section">
    <div class="dw-subhead">
      <div>
        <h2>布局备份</h2>
        <p>快照包含布局、规则、外观和组件文本。恢复快照不会移动文件或安装插件。</p>
      </div>
      <div class="dw-tools">
        <UiButton size="sm" :disabled="readonly" @click="apply({ key: 'import-layout' })"
          >导入布局</UiButton
        >
        <UiButton size="sm" :disabled="readonly" @click="apply({ key: 'export-layout' })"
          >导出布局</UiButton
        >
        <UiButton
          size="sm"
          variant="primary"
          :disabled="readonly || snapshot.pendingHistory"
          @click="apply({ key: 'backup' })"
          >立即备份</UiButton
        >
      </div>
    </div>
    <div class="dw-row">
      <div>
        <strong>每日自动备份</strong>
        <p>过期只清理自动快照，手动备份单独保留。</p>
      </div>
      <div class="dw-tools">
        <UiSelect
          v-if="snapshot.options.daily"
          :model-value="snapshot.options.keepDays"
          :options="days"
          size="sm"
          aria-label="自动备份保留时间"
          :disabled="readonly"
          @update:model-value="apply({ key: 'keep', value: Number($event) })"
        />
        <UiSwitch
          :model-value="snapshot.options.daily"
          aria-label="每日自动备份"
          :disabled="readonly"
          @update:model-value="apply({ key: 'daily' })"
        />
      </div>
    </div>
    <div class="dw-history">
      <p v-if="!snapshot.history.length">还没有备份。</p>
      <div v-for="item in snapshot.history" :key="item.id" class="dw-row">
        <div>
          <strong>{{ item.label }}</strong><small
            >{{ item.daily ? '自动' : '手动' }} · {{ item.cards }} 个组件 ·
            {{ item.rules }} 条规则</small
          >
        </div>
        <div class="dw-tools">
          <UiButton
            size="sm"
            :disabled="readonly || snapshot.pendingHistory"
            @click="
              ask(
                { key: 'restore', value: item.id },
                '恢复此布局？',
                '当前布局将在替换前单独保留。恢复后显示快照中的组件和规则。',
                '恢复布局'
              )
            "
            >恢复</UiButton
          >
          <button
            class="dw-link danger"
            :disabled="readonly || snapshot.pendingHistory"
            @click="
              ask(
                { key: 'delete-backup', value: item.id },
                '删除此快照？',
                item.label + ' 将从备份列表中移除。',
                '删除快照'
              )
            "
          >
            删除
          </button>
        </div>
      </div>
    </div>
    <small
      >导出文件包含组件文本，不包含插件程序。导入后请重新选择映射目录和背景图片，并单独安装需要的插件。</small
    >
    <section class="dw-group">
      <div class="dw-subhead">
        <div>
          <h2>移动与撤销</h2>
          <p>仅这里会改变磁盘路径。预览只列出个人桌面中可移动的项目。</p>
        </div>
        <UiButton
          v-if="move.step === 'idle'"
          :disabled="readonly"
          @click="apply({ key: 'preview' })"
          >预览移动清单</UiButton
        >
      </div>
      <p v-if="move.report">{{ move.report }}</p>
      <div class="dw-tools" v-if="move.step === 'preview'">
        <UiButton size="sm" :disabled="readonly || loading" @click="apply({ key: 'check-all' })">{{
          move.checked ? '全部取消' : '全部勾选'
        }}</UiButton>
        <UiButton
          size="sm"
          variant="ghost"
          :disabled="readonly"
          @click="apply({ key: 'cancel-transfer' })"
          >取消预览</UiButton
        >
      </div>
      <div class="dw-picker-list" v-if="move.total">
        <div v-for="row in rows" :key="row.index" class="dw-picker-row">
          <UiCheckbox
            v-if="move.step === 'preview' && !row.skipped"
            :model-value="row.included"
            :disabled="readonly || loading"
            @update:model-value="apply({ key: 'include', value: row.index })"
            >{{ row.name }}</UiCheckbox
          >
          <span v-else>{{ row.name }}</span><small :class="{ 'dw-warn': row.skipped }">{{
            row.destination
          }}</small>
        </div>
      </div>
      <div v-if="offset || move.total > rows.length" class="dw-tools">
        <UiButton
          size="sm"
          :disabled="!offset || loading"
          @click="offset = Math.max(0, offset - 96)"
          >上一页</UiButton
        >
        <span>{{ offset + 1 }}–{{ offset + rows.length }} / {{ move.total }}</span>
        <UiButton
          size="sm"
          :disabled="offset + rows.length >= move.total || loading"
          @click="offset += rows.length"
          >下一页</UiButton
        >
      </div>
      <div v-if="move.step === 'preview'" class="dw-danger-line">
        <UiButton
          :disabled="readonly || !move.checked || loading"
          variant="danger"
          @click="
            ask(
              { key: 'move' },
              '确认移动 ' + move.checked + ' 项？',
              '将实际移入桌面收纳目录。移动文件夹也会更改内部文件路径。遇到冲突将跳过。',
              '确认移动'
            )
          "
          >移动已勾选的 {{ move.checked }} 项</UiButton
        >
      </div>
      <div v-else-if="move.step === 'undo'" class="dw-tools">
        <UiButton
          :disabled="readonly"
          @click="
            ask(
              { key: 'undo' },
              '撤销上一次移动？',
              '将文件移回原位置，冲突项保留以便重试。',
              '撤销移动'
            )
          "
          >撤销移动</UiButton
        >
        <button
          class="dw-link danger"
          :disabled="readonly"
          @click="
            ask(
              { key: 'finish' },
              '结束并清除撤销记录？',
              '文件将保留在收纳目录，之后无法通过此处撤销。',
              '清除撤销记录'
            )
          "
        >
          结束批次
        </button>
      </div>
    </section>
  </div>
</template>
