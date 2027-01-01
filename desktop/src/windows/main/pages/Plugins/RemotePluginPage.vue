<script setup lang="ts">
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import type { RemoteHostApi } from '@guyantools/plugin-sdk';
import type { MotionHost } from '../../widgets/home/motion/binding';
import { useContextMenu } from '../../composables/useContextMenu';
import {
  remoteWidgetSession,
  type ConnectionState,
} from '../../widgets/home/remote_widget_session';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import UiButton from '../../components/ui/UiButton.vue';
import {
  notifyPluginSurfaceError,
  surfaceError,
  SURFACE_GUIDANCE,
  type SurfaceIssue,
  type PageHostApi,
} from './plugin_surface';

const props = defineProps<{
  pluginId: string;
  pageId: string;
  pageTarget?: string;
  knowledgeEditor?: {
    editorSessionToken: string;
    knowledgePageId: string;
    assetId: string;
    editorId: string;
    formatId: string;
  };
}>();
const emit = defineEmits<{ edited: []; dirty: [value: boolean] }>();
const host = ref<HTMLElement>();
const status = ref<'loading' | 'ready' | 'error'>('loading');
const { visible: confirming } = useConfirmDialog();
const { visible: menuOpen } = useContextMenu();
const connection = ref<ConnectionState>('connected');
const notices = {
  connected: '',
  frozen: '页面已休眠，操作时将唤醒',
  waking: '正在唤醒…',
  confirm: '操作未执行，请重新确认',
  stale: '当前显示的是上次的内容',
  detached: '会话已断开',
};
let issue: SurfaceIssue = 'failed';
let session: ReturnType<typeof remoteWidgetSession> | undefined;
let resize: ResizeObserver | undefined;
let intersection: IntersectionObserver | undefined;
let offOverlay: (() => void) | undefined;
let active = true;
let intersecting = typeof IntersectionObserver === 'undefined';
let overlay = false;
let focused = true;
let mountError: unknown;
let surfaceErrorNotified = false;

function setStatus(
  nextStatus: 'loading' | 'ready' | 'error',
  reason?: 'upgrade' | 'unavailable' | 'disabled'
) {
  status.value = nextStatus;
  if (nextStatus !== 'error' || surfaceErrorNotified) return;
  if (reason === 'upgrade') issue = 'upgrade';
  else if (reason === 'unavailable' || reason === 'disabled') issue = 'unavailable';
  notifyPluginSurfaceError(issue, props.pluginId, mountError);
  surfaceErrorNotified = true;
}

function transport(): RemoteHostApi & MotionHost {
  const api: PageHostApi = window.pluginHostApi;
  return {
    async mountRemoteWidget({ pluginId, widgetId, width, height }) {
      try {
        if (!api.mountRemotePage) throw new Error('RUNTIME_INCOMPATIBLE');
        return await api.mountRemotePage({
          pluginId,
          pageId: props.pageId || widgetId,
          width,
          height,
          ...(props.pageTarget ? { pageTarget: props.pageTarget } : {}),
          ...(props.knowledgeEditor ? { knowledgeEditor: props.knowledgeEditor } : {}),
        });
      } catch (error) {
        mountError = error;
        issue = surfaceError(error);
        throw error;
      }
    },
    sendRemoteWidget: api.sendRemoteWidget,
    motionProject: api.motionProject,
    motionDirty: (dirty) => emit('dirty', dirty),
    readRemoteWidgetAsset: api.readRemoteWidgetAsset,
    onRemoteWidgetFrame: api.onRemoteWidgetFrame,
  };
}

function sync() {
  const el = host.value;
  if (!el || status.value === 'error') return;
  const rect = el.getBoundingClientRect();
  const width = Math.round(el.clientWidth || rect.width);
  const height = Math.round(el.clientHeight || rect.height);
  const visible =
    active &&
    intersecting &&
    !document.hidden &&
    width > 0 &&
    height > 0 &&
    getComputedStyle(el).visibility !== 'hidden';
  const interactive = visible && focused && !overlay && !confirming.value && !menuOpen.value;
  const size = { width, height, colSpan: 1, rowSpan: 1 };
  if (!session && visible) {
    session = remoteWidgetSession(
      el.shadowRoot!,
      transport(),
      (state, reason) => {
        setStatus(state, reason);
      },
      (state) => {
        connection.value = state;
      }
    );
    void session.mount({
      ...size,
      pluginId: props.pluginId,
      widgetId: props.pageId,
      instanceId: props.pageId,
    });
  }
  session?.state(visible, interactive);
  if (visible) session?.resize(size);
}

function focusWindow() {
  focused = true;
  sync();
}
function retryPage() {
  if (status.value !== 'error' || issue !== 'busy') return;
  session?.dispose();
  session = undefined;
  mountError = undefined;
  issue = 'failed';
  surfaceErrorNotified = false;
  connection.value = 'connected';
  status.value = 'loading';
  sync();
}
function blurWindow() {
  focused = false;
  sync();
}
function trackEdit(event: Event) {
  const field = event.composedPath()[0];
  if (host.value?.inert) return;
  // Media projects report dirty state and a durable save from the trusted surface.
  if (host.value?.shadowRoot?.querySelector('gt-motion-canvas')) return;
  if (
    field instanceof HTMLTextAreaElement ||
    (field instanceof HTMLInputElement &&
      !['checkbox', 'radio', 'range', 'button'].includes(field.type))
  )
    emit('edited');
}
function gateKey(event: KeyboardEvent) {
  // The session already handles IME, Tab and Escape. Don't subscribe to global keys.
  if (event.target !== host.value?.shadowRoot?.activeElement) event.stopPropagation();
}
watch([confirming, menuOpen], sync);
onMounted(() => {
  focused = document.hasFocus();
  const el = host.value!;
  const root = el.attachShadow({ mode: 'open' });
  root.addEventListener('input', trackEdit, true);
  root.addEventListener('keydown', gateKey as EventListener, true);
  offOverlay = window.hostOverlayApi?.onState((state) => {
    overlay = !!state;
    sync();
  });
  resize = new ResizeObserver(sync);
  resize.observe(el);
  if (typeof IntersectionObserver !== 'undefined') {
    intersection = new IntersectionObserver((entries) => {
      intersecting = !!entries[entries.length - 1]?.isIntersecting;
      sync();
    });
    intersection.observe(el);
  }
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('focus', focusWindow);
  window.addEventListener('blur', blurWindow);
  sync();
});
onActivated(() => {
  active = true;
  sync();
});
onDeactivated(() => {
  active = false;
  sync();
});
onBeforeUnmount(() => {
  active = false;
  resize?.disconnect();
  intersection?.disconnect();
  offOverlay?.();
  document.removeEventListener('visibilitychange', sync);
  window.removeEventListener('focus', focusWindow);
  window.removeEventListener('blur', blurWindow);
  host.value?.shadowRoot?.removeEventListener('input', trackEdit, true);
  host.value?.shadowRoot?.removeEventListener('keydown', gateKey as EventListener, true);
  session?.dispose();
});
</script>

<template>
  <div class="remote-plugin-page">
    <div ref="host" class="remote-plugin-page__surface" :aria-busy="status === 'loading'" />
    <div v-if="status === 'loading'" role="status">正在加载插件页面…</div>
    <div
      v-if="status === 'ready' && notices[connection]"
      class="remote-plugin-page__notice"
      role="status"
    >
      {{ notices[connection] }}
    </div>
    <div v-if="status === 'error'" class="remote-plugin-page__surface-failed" role="status">
      <div v-if="issue === 'busy'" class="remote-plugin-page__retry">
        <strong>{{ SURFACE_GUIDANCE.busy[0] }}</strong>
        <span>{{ SURFACE_GUIDANCE.busy[1] }}</span>
        <UiButton variant="primary" @click="retryPage">重试</UiButton>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.remote-plugin-page {
  position: relative;
  height: 100%;
  isolation: isolate;
  > [role] {
    position: absolute;
    inset: 0;
  }
  > [role='status'] {
    display: grid;
    place-items: center;
    color: var(--ui-text-muted);
  }
  > .remote-plugin-page__notice {
    inset: auto 12px 12px auto;
    padding: 6px 10px;
    background: var(--ui-surface-panel);
    pointer-events: none;
  }
}
.remote-plugin-page__retry {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 20px;
  text-align: center;

  strong {
    color: var(--ui-text-primary);
    font-size: 16px;
  }
}
.remote-plugin-page__surface {
  width: 100%;
  height: 100%;
  container-type: size;
  contain: strict;
  overflow: auto;
  scrollbar-width: thin;
  user-select: text;
  html.light & {
    color-scheme: light;
  }
  html.dark & {
    color-scheme: dark;
  }
}
</style>
