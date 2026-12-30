<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import {
  desktopFileOrders,
  type DesktopFileOrder,
  type DesktopKind,
  type DesktopKey,
} from '@/contracts/desktop_widgets';
import UiButton from '../../components/ui/UiButton.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import DesktopGlyph from './DesktopGlyph.vue';
import DesktopAssignment from './DesktopAssignment.vue';
import { revisionOf, useDesktopPanel } from './useDesktopPanel';
const { snapshot, current, selected, tab, readonly, apply, ask, drafts } = useDesktopPanel();
const card = computed(() => current.value?.card);
const pick = ref(false);
const draft = computed(() => drafts.get(selected.value));
const name = computed(() => draft.value?.title?.value ?? card.value?.title ?? '');
const note = computed(() => draft.value?.note?.value ?? card.value?.note ?? '');
const conflicts = computed(() =>
  (['title', 'note'] as const).filter((field) => {
    const change = draft.value?.[field];
    return change && change.original !== card.value?.[field];
  })
);
const invalid = computed(
  () => !name.value.trim() || [...name.value].length > 32 || [...note.value].length > 1500
);
const kinds: Record<
  Exclude<DesktopKind, 'plugin'>,
  { label: string; key: DesktopKey; desc: string }
> = {
  desktop: {
    label: '收纳盒',
    key: 'add-box',
    desc: '把桌面项目放进同一个盒子，保留原路径。',
  },
  folder: {
    label: '映射文件夹',
    key: 'add-folder',
    desc: '在桌面浏览指定目录，文件仍保留在原文件夹。',
  },
};
const provider = computed(() =>
  current.value?.extension?.available
    ? snapshot.value?.providers?.find(
        (p) =>
          p.key === card.value?.plugin?.key && p.installedAt === card.value?.plugin?.installedAt
      )
    : undefined
);
const textLabel = computed(() => provider.value?.widget.card.textLabel);
const cardChoices = computed(
  () =>
    snapshot.value?.cards.map(({ card }) => ({
      label: card.title + (drafts.has(card.id) ? ' · 草稿' : '') + (!card.visible ? ' · 隐藏' : ''),
      value: card.id,
    })) ?? []
);
const viewOptions = [
  { label: '网格', value: 0 },
  { label: '列表', value: 1 },
];
const orderLabels: Record<DesktopFileOrder, string> = {
  name: '按名称',
  modified: '最近修改优先',
  category: '按分类',
  extension: '按文件类型',
  size: '大文件优先',
};
const orderOptions = [
  { label: '跟随全局', value: 0 },
  ...desktopFileOrders.map((key, i) => ({ label: orderLabels[key], value: i + 1 })),
];
const order = computed(() =>
  card.value?.fileOrder ? desktopFileOrders.indexOf(card.value.fileOrder) + 1 : 0
);
const hoverOptions = [
  { label: '跟随偏好', value: 0 },
  { label: '悬停时展开', value: 1 },
  { label: '保持折叠', value: 2 },
];
const monitor = computed(() =>
  Math.max(1, (snapshot.value?.monitors.findIndex((m) => m.id === current.value?.monitor) ?? 0) + 1)
);
const displays = computed(
  () =>
    snapshot.value?.monitors.map((screen, i) => ({
      value: screen.id,
      label:
        '显示器 ' +
        (i + 1) +
        ' · ' +
        screen.width +
        ' × ' +
        screen.height +
        (screen.primary ? ' · 主屏' : ''),
    })) ?? []
);
watch(
  () => card.value?.id,
  () => {
    pick.value = false;
  }
);

function edit(field: 'title' | 'note', value: string) {
  const row = card.value;
  if (!row || !snapshot.value) return;
  const change = draft.value ?? {
    generation: snapshot.value.generation,
    kind: row.kind,
    instanceId: row.plugin?.instanceId,
  };
  if (value === row[field]) delete change[field];
  else change[field] = { original: change[field]?.original ?? row[field], value };
  if (!change.title && !change.note) drafts.delete(row.id);
  else drafts.set(row.id, change);
}

function keep(field: 'title' | 'note') {
  const change = draft.value?.[field];
  if (change && card.value) change.original = card.value[field];
}

async function save() {
  const row = card.value;
  const state = snapshot.value;
  if (!row || !state || !draft.value || invalid.value || readonly.value || conflicts.value.length)
    return;
  const title = name.value.trim();
  const body = note.value;
  const applied = await apply(
    { key: 'save-card', card: row.id, text: title, ...(textLabel.value ? { note: body } : {}) },
    revisionOf(state)
  );
  if (applied && drafts.get(row.id)?.title?.value.trim() === title) drafts.delete(row.id);
}

function remove() {
  const item = card.value;
  if (!item) return;
  const box = item.kind === 'desktop';
  const label = box ? '解散' : '移除';
  void ask(
    { key: box ? 'dissolve-box' : 'remove', card: item.id },
    label + '“' + item.title + '”？',
    box
      ? '解除项目和规则的归属。已实际移动的文件仍在收纳目录，其他文件路径不变。'
      : textLabel.value
        ? '该组件的正文会一起移除。'
        : '只移除此组件，原始文件保持不变。',
    label
  );
}
</script>
<template>
  <div v-if="snapshot" class="dw-cards">
    <div class="dw-add">
      <span>添加组件</span>
      <button
        v-for="(item, kind) in kinds"
        :key="item.key"
        type="button"
        :disabled="readonly"
        :title="item.desc"
        @click="apply({ key: item.key })"
      >
        <DesktopGlyph :name="kind" :size="16" />{{ item.label }}
      </button>
      <button
        v-for="item in snapshot.providers.slice(0, 4)"
        :key="item.key"
        type="button"
        :disabled="readonly"
        :title="
          [item.widget.title, item.pluginName, item.widget.description].filter(Boolean).join(' · ')
        "
        @click="apply({ key: 'add-extension', text: item.key })"
      >
        <DesktopGlyph name="extension" :size="16" /><span>{{ item.widget.title }}</span>
      </button>
      <button type="button" class="dw-more" @click="tab = 'plugins'">
        <DesktopGlyph name="extension" :size="16" />浏览扩展组件
      </button>
    </div>
    <div v-if="!snapshot.cards.length" class="dw-empty dw-start">
      <svg width="184" height="106" viewBox="0 0 184 106" aria-hidden="true">
        <rect
          x="2"
          y="2"
          width="180"
          height="91"
          rx="10"
          fill="currentColor"
          fill-opacity=".045"
          stroke="currentColor"
          stroke-width="2"
        />
        <g fill="currentColor">
          <rect x="15" y="16" width="66" height="64" rx="6" opacity=".14" />
          <rect x="91" y="16" width="77" height="26" rx="5" opacity=".28" />
          <rect x="91" y="50" width="77" height="30" rx="5" opacity=".14" />
          <rect
            v-for="i in 6"
            :key="i"
            :x="24 + ((i - 1) % 3) * 19"
            :y="29 + Math.floor((i - 1) / 3) * 20"
            width="11"
            height="12"
            rx="3"
            opacity=".76"
          />
        </g>
        <path
          d="M69 103h46m-23-9v8m10-34l11-6 10 4 12-9 18 8"
          fill="none"
          stroke="currentColor"
          stroke-width="3"
          stroke-linecap="round"
        />
      </svg>
      <h2>从第一组桌面图标开始</h2>
      <p>按类型整理会创建“快捷入口”和“桌面文件”两个收纳盒。也可以先建一个空盒，自己选择项目。</p>
      <div class="dw-tools">
        <UiButton variant="primary" :disabled="readonly" @click="apply({ key: 'presets' })"
          >按类型整理</UiButton
        ><UiButton :disabled="readonly" @click="apply({ key: 'add-box' })">新建空盒</UiButton>
      </div>
    </div>
    <div v-else class="dw-split">
      <aside class="dw-rail">
        <header class="dw-subhead">
          <h2>
            组件 <small>{{ snapshot.cards.length }}</small>
          </h2>
          <UiSelect
            class="dw-card-picker"
            aria-label="切换当前组件"
            size="sm"
            :options="cardChoices"
            :model-value="selected"
            @update:model-value="selected = Number($event)"
          />
          <UiButton
            size="sm"
            variant="ghost"
            :disabled="readonly"
            @click="apply({ key: 'arrange' })"
            >自动排布</UiButton
          >
        </header>
        <div class="dw-list">
          <button
            v-for="row in snapshot.cards"
            :key="row.card.id"
            type="button"
            class="dw-list-row"
            :aria-pressed="selected === row.card.id"
            @click="selected = row.card.id"
          >
            <span class="dw-glyph" :data-kind="row.card.kind"
              ><DesktopGlyph
                :name="row.card.kind === 'plugin' ? 'extension' : row.card.kind"
                :size="18"
            /></span>
            <span class="dw-truncate"
              ><strong>{{ row.card.title }}</strong
              ><small
                v-if="
                  row.typeName !== row.card.title ||
                  row.card.kind === 'desktop' ||
                  row.card.kind === 'folder'
                "
                >{{ row.typeName
                }}{{
                  row.card.kind === 'desktop' || row.card.kind === 'folder'
                    ? ' · ' + row.count + ' 项'
                    : ''
                }}</small
              ></span
            >
            <small v-if="drafts.has(row.card.id)" class="dw-muted">草稿</small>
            <span v-else-if="row.extension && !row.extension.available" class="dw-muted"
              >未连接</span
            >
            <span v-else-if="!row.card.visible" class="dw-muted">隐藏</span>
            <DesktopGlyph v-else-if="row.card.locked" name="lock" :size="14" />
            <DesktopGlyph v-else-if="selected === row.card.id" name="check" :size="16" />
          </button>
        </div>
        <div class="dw-rail-bottom">
          <button class="dw-link" :disabled="readonly" @click="apply({ key: 'desktop' })">
            打开桌面文件夹
          </button>
        </div>
      </aside>
      <article v-if="card && current" class="dw-editor">
        <div class="dw-subhead">
          <div class="dw-title">
            <span class="dw-glyph" :data-kind="card.kind"
              ><DesktopGlyph :name="card.kind === 'plugin' ? 'extension' : card.kind" :size="22"
            /></span>
            <div>
              <h2>{{ card.title }}</h2>
              <small
                >显示器 {{ monitor }} · {{ card.pos.width }} × {{ card.pos.height
                }}{{ current.stacked ? ' · 已合并' : '' }}</small
              >
            </div>
          </div>
          <UiButton variant="secondary" size="sm" @click="tab = 'appearance'">组件外观</UiButton>
        </div>
        <div class="dw-options">
          <label v-for="opt in ['visible', 'lock', 'fold'] as const" :key="opt">
            {{ opt === 'visible' ? '显示' : opt === 'lock' ? '锁定' : '折叠' }}
            <UiSwitch
              :model-value="
                opt === 'visible' ? card.visible : opt === 'lock' ? card.locked : card.folded
              "
              :aria-label="
                opt === 'visible' ? '显示组件' : opt === 'lock' ? '锁定组件' : '折叠组件'
              "
              :disabled="readonly"
              @update:model-value="apply({ key: opt, card: card.id })"
            />
          </label>
        </div>
        <div class="dw-fields">
          <label
            >组件名称<UiInput
              :model-value="name"
              aria-label="组件名称"
              :disabled="readonly"
              @update:model-value="edit('title', $event)"
              @keydown.enter="!$event.isComposing && save()"
          /></label>
          <label v-if="textLabel"
            >{{ textLabel
            }}<UiTextarea
              :model-value="note"
              :rows="6"
              :disabled="readonly"
              :aria-label="textLabel"
              @update:model-value="edit('note', $event)"
          /></label>
          <div v-for="field in conflicts" :key="field" class="dw-conflict" role="alert">
            <strong>{{ field === 'title' ? '组件名称' : textLabel }}已在另一处修改</strong>
            <p>{{ card[field] || '（已清空）' }}</p>
            <div class="dw-tools">
              <UiButton size="sm" @click="edit(field, card[field])">使用新内容</UiButton>
              <UiButton size="sm" variant="ghost" @click="keep(field)">保留我的草稿</UiButton>
            </div>
          </div>
          <div v-if="draft" class="dw-tools">
            <UiButton
              size="sm"
              variant="primary"
              :disabled="readonly || invalid || !!conflicts.length"
              @click="save"
              >保存修改</UiButton
            >
            <UiButton size="sm" variant="ghost" @click="drafts.delete(card.id)">放弃修改</UiButton>
            <small v-if="[...name].length > 32 || [...note].length > 1500"
              >名称不超过 32 字，正文不超过 1500 字。</small
            >
          </div>
        </div>
        <section v-if="card.kind === 'desktop' || card.kind === 'folder'" class="dw-group">
          <div class="dw-subhead">
            <h3>{{ card.kind === 'desktop' ? '收纳项目' : '映射文件夹' }} · {{ current.count }}</h3>
            <UiButton
              v-if="card.kind === 'desktop'"
              size="sm"
              :disabled="readonly"
              variant="primary"
              @click="pick = true"
              >选择桌面项目</UiButton
            >
            <UiButton
              v-else
              size="sm"
              :disabled="readonly"
              @click="apply({ key: 'remap', card: card.id })"
              >更换目录</UiButton
            >
          </div>
          <p v-if="card.kind === 'folder'" class="dw-path">{{ card.folder || '尚未指定文件夹' }}</p>
          <div class="dw-file-display">
            <label
              >视图
              <UiSelect
                size="sm"
                aria-label="盒内视图"
                :options="viewOptions"
                :disabled="readonly"
                :model-value="card.listView ? 1 : 0"
                @update:model-value="
                  apply({ key: 'box-view', card: card.id, value: Number($event) })
                "
              />
            </label>
            <label
              >排序
              <UiSelect
                size="sm"
                aria-label="当前盒子排序"
                :options="orderOptions"
                :disabled="readonly"
                :model-value="order"
                @update:model-value="
                  apply({ key: 'box-order', card: card.id, value: Number($event) })
                "
              />
            </label>
          </div>
          <p class="dw-warn" v-if="current.error">{{ current.error }}</p>
          <ul
            v-if="current.samples.length"
            class="dw-samples"
            :class="{ 'dw-list-view': card.listView }"
          >
            <li v-for="(file, i) in current.samples" :key="i">
              <DesktopGlyph name="file" :size="15" /><span :title="file">{{ file }}</span>
            </li>
            <li v-if="current.count > current.samples.length">
              另有 {{ current.count - current.samples.length }} 项
            </li>
          </ul>
          <p v-else-if="!current.error">
            {{ card.kind === 'folder' ? '当前目录为空。' : '可从桌面拖入图标，或按规则自动收纳。' }}
          </p>
          <div class="dw-row">
            <div>
              <strong>内容区点击穿透</strong>
              <small>开启后可直接操作下方桌面，标题和菜单仍可用。</small>
            </div>
            <UiSwitch
              aria-label="内容区点击穿透"
              :model-value="!!card.clickThrough"
              :disabled="readonly"
              @update:model-value="
                apply({ key: 'box-click-through', card: card.id, value: Number($event) })
              "
            />
          </div>
          <div class="dw-row" v-if="card.kind === 'desktop'">
            <span>悬停展开</span>
            <UiSelect
              size="sm"
              aria-label="悬停展开"
              :model-value="card.hoverExpand === undefined ? 0 : card.hoverExpand ? 1 : 2"
              :options="hoverOptions"
              :disabled="readonly"
              @update:model-value="
                apply({ key: 'box-hover-expand', card: card.id, value: Number($event) })
              "
            />
          </div>
          <div class="dw-tools" v-if="card.kind === 'desktop'">
            <button class="dw-link" @click="tab = 'rules'">管理整理规则</button>
            <button
              class="dw-link"
              v-if="current.stacked"
              :disabled="readonly"
              @click="apply({ key: 'detach-box', card: card.id })"
            >
              分离收纳盒
            </button>
          </div>
        </section>
        <section v-else class="dw-group">
          <template v-if="provider">
            <div class="dw-subhead">
              <h3>{{ provider.pluginName }}</h3>
            </div>
            <p>{{ provider.widget.description }}</p>
            <div v-if="provider.widget.card.actions.length" class="dw-tools dw-player">
              <UiButton
                v-for="(item, i) in provider.widget.card.actions"
                :key="item.id"
                :variant="i === provider.widget.card.actions.length - 1 ? 'primary' : 'secondary'"
                size="sm"
                :disabled="
                  readonly ||
                  current.extension?.busy ||
                  !card.visible ||
                  card.folded ||
                  !snapshot.showing
                "
                @click="apply({ key: 'extension-action', card: card.id, text: item.id })"
              >
                {{ item.label }}
              </UiButton>
              <small v-if="!card.visible || !snapshot.showing || card.folded"
                >显示并展开组件后可操作。</small
              >
              <small v-else-if="current.extension?.view.message">{{
                current.extension.view.message
              }}</small>
            </div>
            <div class="dw-row">
              <strong>内容区点击穿透</strong>
              <UiSwitch
                aria-label="内容区点击穿透"
                :model-value="!!card.clickThrough"
                :disabled="readonly"
                @update:model-value="
                  apply({ key: 'box-click-through', card: card.id, value: Number($event) })
                "
              />
            </div>
          </template>
          <template v-else>
            <h3>插件未连接</h3>
            <template v-if="current.extension?.reconnect">
              <p>
                “{{
                  current.extension.reconnect
                }}”已重新安装。确认来源后可将这张卡片交给新安装的插件。
              </p>
              <UiButton
                size="sm"
                :disabled="readonly"
                @click="
                  ask(
                    { key: 'reconnect-extension', card: card.id },
                    '重新连接这张卡片？',
                    '新安装的“' +
                      current.extension.reconnect +
                      '”将能读取这张卡片的布局和已有文本。请确认你信任它的来源。',
                    '重新连接'
                  )
                "
                >重新连接</UiButton
              >
            </template>
            <p v-else>
              已保留卡片布局和内容。请在插件页安装并启用对应的插件，检查授权和当前工作区。
            </p>
            <small class="dw-path">{{ card.plugin?.key }}</small>
            <button class="dw-link" @click="tab = 'plugins'">管理扩展组件</button>
          </template>
        </section>
        <div v-if="displays.length > 1 && !card.surface" class="dw-row">
          <div>
            <strong>所在屏幕</strong
            ><small>{{
              card.locked ? '请先解锁组件再移动。' : '切换后放在目标屏幕的可用位置。'
            }}</small>
          </div>
          <UiSelect
            :options="displays"
            size="sm"
            :model-value="current.monitor"
            :disabled="readonly || card.locked"
            aria-label="所在屏幕"
            @update:model-value="apply({ key: 'position', card: card.id, text: String($event) })"
          />
        </div>
        <div v-if="!card.surface" class="dw-danger-line">
          <button class="dw-link danger" :disabled="readonly" @click="remove">
            {{ card.kind === 'desktop' ? '解散收纳盒' : '移除组件' }}
          </button>
        </div>
        <DesktopAssignment v-if="pick" :card="card" @close="pick = false" />
      </article>
    </div>
  </div>
</template>
