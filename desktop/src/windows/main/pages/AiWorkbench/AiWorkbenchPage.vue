<script lang="ts" setup>
import { defineCustomElements } from '@guyantools/ui-core';
import { computed, ref, watch, onMounted, onActivated, onDeactivated, onBeforeUnmount } from 'vue';
import {
  MessagesSquare,
  Images,
  Settings2,
  PanelLeftOpen,
  PanelLeftClose,
  CornerUpLeft,
  Aperture,
  X,
  TriangleAlert,
} from '@lucide/vue';
import { provideWorkbench } from './workbench';
import ChatPane from './ChatPane.vue';
import ImageStudio from './ImageStudio.vue';
import ModelServices from './ModelServices.vue';

defineCustomElements();
const w = provideWorkbench();
const root = ref<HTMLElement>();
const source = computed(() => w.topics.find((t) => t.id === w.studio.topicId));
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape' && !e.defaultPrevented && w.drawer && !w.notice) w.drawer = false;
}
function hidePopups() {
  root.value?.querySelectorAll('gt-select').forEach((el) => {
    void (el as HTMLElement & { closeOptions?: () => Promise<void> }).closeOptions?.();
  });
}
function detach() {
  window.removeEventListener('keydown', escape);
  hidePopups();
}
watch(() => w.view, hidePopups);
onMounted(() => window.addEventListener('keydown', escape));
onActivated(() => window.addEventListener('keydown', escape));
onDeactivated(detach);
onBeforeUnmount(detach);
</script>
<template>
  <div ref="root" class="ai-workbench" :data-view="w.view">
    <div v-if="!w.ready" class="boot">
      <TriangleAlert v-if="w.failure" class="ico" />
      <p>{{ w.failure || '正在打开 AI 工作台…' }}</p>
      <gt-button v-if="w.failure" size="sm" @click="w.open">重试</gt-button>
    </div>
    <template v-else>
      <div v-if="w.view !== 'service'" class="commandbar">
        <div class="modes" role="group" aria-label="工作区">
          <gt-button
            class="action"
            variant="ghost"
            id="toChat"
            :aria-pressed="w.view === 'chat'"
            @click="w.go('chat')"
          >
            <MessagesSquare class="ico" />对话
          </gt-button>
          <gt-button
            class="action"
            variant="ghost"
            id="toStudio"
            :aria-pressed="w.view === 'studio'"
            @click="w.go('studio')"
          >
            <Images class="ico" />生图<span v-if="w.pending" class="pulse" />
          </gt-button>
        </div>
        <div v-if="w.view === 'chat' || source" class="toolbar-title">
          <span class="vline" />
          <template v-if="w.view === 'chat'">
            <gt-icon-button
              size="sm"
              id="collapse"
              aria-label="展开或收起话题"
              @click="w.toggleAside"
              ><PanelLeftOpen v-if="w.collapsed" class="ico" /><PanelLeftClose v-else class="ico"
            /></gt-icon-button>
            <h1 :title="w.current.title">{{ w.current.title }}</h1>
          </template>
          <gt-button
            variant="ghost"
            v-else-if="source"
            class="action origin"
            title="返回来源话题"
            @click="w.selectTopic(source.id)"
          >
            <CornerUpLeft class="ico" />{{ source.title }}
          </gt-button>
        </div>
        <div class="grow" />
        <gt-select
          v-if="w.view === 'chat' && w.chatOptions.length"
          id="model"
          class="chat-model"
          size="sm"
          aria-label="对话模型"
          placeholder="选择模型"
          :options="w.chatOptions"
          :value="w.chatModel?.value ?? ''"
          @gt-change="w.chooseChat($event.detail.value)"
          ><Aperture slot="prefix" class="ico"
        /></gt-select>
        <gt-button id="toService" size="sm" @click="w.go('service')"
          ><Settings2 slot="prefix" class="ico" />模型与服务</gt-button
        >
      </div>
      <ChatPane v-show="w.view === 'chat'" />
      <ImageStudio v-if="w.view === 'studio'" />
      <ModelServices v-if="w.view === 'service'" />
      <gt-dialog
        v-if="w.notice && w.active"
        :open="true"
        :aria-label="w.notice.title"
        @gt-open-change="!$event.detail.open && w.decide(false)"
      >
        <div slot="header" class="ai-workbench-overlay">
          <div class="dialog-head">
            <h2>{{ w.notice.title }}</h2>
            <div class="grow" />
            <gt-icon-button size="sm" aria-label="关闭" @click="w.decide(false)"
              ><X class="ico"
            /></gt-icon-button>
          </div>
        </div>
        <div class="ai-workbench-overlay">
          <div class="dialog-body">{{ w.notice.body }}</div>
        </div>
        <div slot="footer" class="ai-workbench-overlay">
          <div class="dialog-foot">
            <div class="grow" />
            <gt-button size="sm" @click="w.decide(false)">取消</gt-button
            ><gt-button id="accept" size="sm" variant="primary" @click="w.decide(true)">{{
              w.notice.accept
            }}</gt-button>
          </div>
        </div>
      </gt-dialog>
      <div v-if="w.toast && w.active" class="toast" role="status">{{ w.toast }}</div>
    </template>
  </div>
</template>
<style lang="scss">
@use './workbench';
</style>
