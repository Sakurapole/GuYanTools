<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type {
  HomeWallpaperCatalog,
  HomeWallpaperProject,
  HomeWallpaperSelection,
} from '@/contracts/home_wallpaper';
import UiButton from '../../components/ui/UiButton.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import UiTabs from '../../components/ui/UiTabs.vue';

const props = defineProps<{ current?: HomeWallpaperSelection }>();
const emit = defineEmits<{ close: []; confirm: [selection?: HomeWallpaperSelection] }>();
const library = shallowRef<HomeWallpaperCatalog>();
const loading = ref(true);
const error = ref('');
const mode = ref<'custom' | 'project' | 'sync'>(props.current?.mode ?? 'project');
const projectId = ref(props.current?.mode === 'project' ? props.current.projectId : '');
const monitor = ref(props.current?.mode === 'sync' ? props.current.monitor : '');
const search = ref('');
const page = ref(0);
const pageSize = 8;
const thumbnails = ref<Record<string, string>>({});
const tabs = [
  { key: 'project', label: '选择壁纸' },
  { key: 'sync', label: '跟随桌面' },
  { key: 'custom', label: '自定义背景' },
];
const kinds = { scene: '场景', video: '视频', web: '网页' };
const origins = { workshop: '创意工坊', local: '本地', builtin: '内置' };
const filtered = computed(() => {
  const keyword = search.value.trim().toLocaleLowerCase();
  return (library.value?.projects ?? []).filter(
    (p) =>
      !keyword ||
      [p.title, kinds[p.kind], origins[p.origin]].join(' ').toLocaleLowerCase().includes(keyword)
  );
});
const total = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)));
const visible = computed(() =>
  filtered.value.slice(page.value * pageSize, (page.value + 1) * pageSize)
);
const monitors = computed(() => library.value?.monitors ?? []);
const project = (id?: string) => library.value?.projects.find((p) => p.id === id);
const chosen = computed(() =>
  mode.value === 'project'
    ? project(projectId.value)
    : project(monitors.value.find((m) => m.id === monitor.value)?.projectId)
);
let revision = 0;

async function reload() {
  const token = ++revision;
  error.value = '';
  loading.value = true;
  library.value = undefined;
  try {
    const api = window.homeWallpaperApi;
    if (!api) throw new Error('请在 Windows 主窗口中使用 Wallpaper Engine。');
    const data = await api.list();
    if (token !== revision) return;
    library.value = data;
    if (!data.monitors.some((m) => m.id === monitor.value))
      monitor.value = data.monitors[0]?.id ?? '';
    search.value = '';
    const index = data.projects.findIndex((p) => p.id === projectId.value);
    page.value = Math.max(0, Math.floor(index / pageSize));
    if (!data.projects.length) error.value = '未找到支持的场景、视频或网页壁纸。';
  } catch (reason) {
    if (token === revision)
      error.value =
        reason instanceof Error ? reason.message.replace(/^.*?Error: /, '') : '壁纸库加载失败';
  } finally {
    if (token === revision) loading.value = false;
  }
}

watch(search, () => {
  page.value = 0;
});
watch([visible, mode, monitors], ([items, tab, displays], _, cleanup) => {
  let live = true;
  cleanup(() => {
    live = false;
  });
  const list =
    tab === 'project' ? items : tab === 'sync' ? displays.map((m) => project(m.projectId)) : [];
  void (async () => {
    for (const item of list) {
      if (!live) return;
      if (!item?.preview || thumbnails.value[item.id]) continue;
      const data = await window.homeWallpaperApi
        ?.thumbnail(item.id)
        .catch((): undefined => undefined);
      if (live && data) thumbnails.value[item.id] = data;
    }
  })();
});

function describe(item?: HomeWallpaperProject) {
  return item ? origins[item.origin] + ' · ' + kinds[item.kind] : '';
}
function apply() {
  if (mode.value === 'custom') emit('confirm', undefined);
  else if (mode.value === 'sync' && chosen.value)
    emit('confirm', { mode: 'sync', monitor: monitor.value });
  else if (chosen.value) emit('confirm', { mode: 'project', projectId: chosen.value.id });
}
onMounted(reload);
onBeforeUnmount(() => {
  revision++;
});
</script>

<template>
  <UiDialog
    :model-value="true"
    width="800px"
    max-width="94vw"
    :close-on-mask="false"
    aria-label="Wallpaper Engine 壁纸"
    @update:model-value="!$event && emit('close')"
  >
    <template #header>
      <div class="wall-dialog__header">
        <h3>Wallpaper Engine</h3>
        <UiButton variant="ghost" size="sm" :disabled="loading" @click="reload">重新加载</UiButton>
        <UiIconButton variant="ghost" size="sm" aria-label="关闭" @click="emit('close')"
          >✕</UiIconButton
        >
      </div>
    </template>
    <div class="wall-dialog">
      <UiTabs v-model="mode" :items="tabs" variant="line" stretch size="sm" />
      <UiScrollbar class="wall-dialog__scroll" :x="false" :size="6">
        <div v-if="mode === 'custom'" class="wall-dialog__status">
          <strong>恢复当前分类的自定义背景</strong>
          <span
            >保留原有的颜色、图片、视频和明暗主题设置。应用后可在「区域个性化配置」中继续编辑。</span
          >
        </div>
        <div v-else-if="loading || error" class="wall-dialog__status" role="status">
          {{ loading ? '正在读取本机壁纸库…' : error }}
        </div>
        <template v-else-if="mode === 'project'">
          <div class="wall-dialog__toolbar">
            <UiInput v-model="search" placeholder="搜索名称、来源或类型" />
            <span>{{ filtered.length }} 个项目</span>
            <UiButton size="sm" variant="secondary" :disabled="page === 0" @click="page--"
              >上一页</UiButton
            >
            <span>{{ page + 1 }} / {{ total }}</span>
            <UiButton size="sm" variant="secondary" :disabled="page + 1 >= total" @click="page++"
              >下一页</UiButton
            >
          </div>
          <div v-if="visible.length" class="wall-dialog__projects">
            <button
              v-for="item in visible"
              :key="item.id"
              type="button"
              class="wall-choice"
              :aria-pressed="projectId === item.id"
              :title="item.title"
              @click="projectId = item.id"
            >
              <img v-if="thumbnails[item.id]" :src="thumbnails[item.id]" alt="" draggable="false" />
              <span v-else class="wall-choice__placeholder">{{ kinds[item.kind] }}</span>
              <strong>{{ item.title }}</strong>
              <small>{{ describe(item) }}</small>
            </button>
          </div>
          <div v-else class="wall-dialog__status">没有找到匹配的壁纸</div>
        </template>
        <template v-else>
          <p class="wall-dialog__note">
            选择要跟随的显示器。桌面更换壁纸时，首页会独立渲染同一项目。动画和视频进度可能不同。
          </p>
          <div v-if="monitors.length" class="wall-dialog__projects wall-dialog__monitors">
            <button
              v-for="display in monitors"
              :key="display.id"
              type="button"
              class="wall-choice"
              :aria-pressed="monitor === display.id"
              @click="monitor = display.id"
            >
              <img
                v-if="thumbnails[display.projectId]"
                :src="thumbnails[display.projectId]"
                alt=""
                draggable="false"
              />
              <span v-else class="wall-choice__placeholder">Wallpaper Engine</span>
              <strong>显示器 {{ Number(display.id.slice(7)) + 1 }}</strong>
              <small>{{ project(display.projectId)?.title }}</small>
            </button>
          </div>
          <div v-else class="wall-dialog__status">
            当前没有可跟随的显示器，请在 Wallpaper Engine 设置壁纸后重新加载。
          </div>
        </template>
      </UiScrollbar>
    </div>
    <template #footer>
      <div class="wall-dialog__footer">
        <span>{{
          mode === 'custom' ? '使用原有背景' : chosen?.title || '只更改当前分类和主题的背景'
        }}</span>
        <UiButton size="sm" variant="secondary" @click="emit('close')">取消</UiButton>
        <UiButton
          size="sm"
          variant="primary"
          :disabled="mode !== 'custom' && !chosen"
          @click="apply"
          >应用背景</UiButton
        >
      </div>
    </template>
  </UiDialog>
</template>

<style lang="scss" scoped>
.wall-dialog__header,
.wall-dialog__footer,
.wall-dialog__toolbar {
  display: flex;
  gap: 10px;
  align-items: center;
  color: var(--ui-text-secondary);
  font-size: 13px;
  padding: 14px 20px;
  h3 {
    margin: 0 auto 0 0;
    font-size: 17px;
    color: var(--ui-text-primary);
  }
}
.wall-dialog {
  width: 100%;
  min-width: 0;
  padding-inline: 20px;
  box-sizing: border-box;
  color: var(--ui-text-primary);
}
.wall-dialog__scroll {
  height: min(410px, calc(100dvh - 238px));
  min-height: 126px;
}
.wall-dialog__toolbar {
  padding: 16px 0;
  flex-wrap: wrap;
  font-variant-numeric: tabular-nums;
  > :first-child {
    flex: 1;
    min-width: 150px;
  }
}
.wall-dialog__projects {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(164px, 100%), 1fr));
  gap: 14px 12px;
  padding: 3px 4px 12px;
}
.wall-dialog__monitors {
  grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
}
.wall-dialog__note {
  font-size: 13px;
  line-height: 1.6;
  color: var(--ui-text-secondary);
}
.wall-choice {
  appearance: none;
  background: var(--ui-surface-panel-muted);
  border: 1px solid var(--ui-border-subtle);
  border-radius: 0;
  padding: 0 0 9px;
  text-align: left;
  min-width: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    outline: 1px solid var(--ui-border-accent);
  }
  &[aria-pressed='true'] {
    outline: 2px solid var(--ui-button-primary-bg);
  }
  img,
  .wall-choice__placeholder {
    width: 100%;
    aspect-ratio: 16/9;
    object-fit: cover;
    display: grid;
    place-items: center;
    color: var(--ui-text-muted);
    background: var(--ui-acrylic-inset);
    font-size: 13px;
  }
  strong,
  small {
    display: block;
    margin: 8px 10px 0;
    font-weight: 550;
    font-size: 13px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  small {
    margin-top: 3px;
    font-size: 11px;
    font-weight: 400;
    color: var(--ui-text-muted);
  }
}
.wall-dialog__status {
  display: grid;
  align-content: center;
  justify-items: center;
  text-align: center;
  gap: 12px;
  min-height: 172px;
  padding: 16px;
  color: var(--ui-text-secondary);
  line-height: 1.7;
  font-size: 14px;
}
.wall-dialog__footer {
  border-top: 1px solid var(--ui-border-subtle);
  span {
    min-width: 0;
    margin-right: auto;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
