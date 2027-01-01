<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import {
  Settings2 as SettingsIcon,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CodeXml,
  Copy,
  Download,
  History,
  Image as Picture,
  ImagePlus,
  MessageSquare,
  PanelLeft,
  Paperclip,
  PenTool,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Sparkles,
  SquarePen,
  SquareStop,
  ThumbsUp,
  Trash2,
  WandSparkles,
  X,
} from '@lucide/vue';
import {
  AI_AGENTS,
  AI_TEXT_LIMIT,
  AI_PROMPT_LIMIT,
  type AiAgent,
  type AiMessage,
  type AiTopic,
} from '@/contracts/ai_workbench';
import { useWorkbench } from './workbench';
import { useConversationScroll } from './useConversationScroll';
import MarkdownAnswer from './MarkdownAnswer.vue';
import AssetImage from './AssetImage.vue';
const w = useWorkbench();
const { log, content, position, visibleMessages, range, vMeasure, bottom, onScroll, gesture } =
  useConversationScroll();
const agentOptions = Object.entries(AI_AGENTS).map(([value, label]) => ({ value, label }));
const icons = { general: Sparkles, visual: PenTool, coding: CodeXml, writing: BookOpen };
const query = ref(''),
  search = ref(false),
  picker = ref<
    HTMLElement & { files: () => Promise<FileList | null>; clear: () => Promise<void> }
  >();
const editing = ref(false),
  title = ref('');
const lightbox = ref('');
const historyOpen = ref(false);
const stamp = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const waiting = computed(
  () => new Set(w.messages.filter((m) => m.status === 'running').map((m) => m.topicId))
);
const groups = computed(() => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const sections = ['置顶', '今天', '昨天', '更早'].map((label) => ({
    label,
    rows: [] as AiTopic[],
  }));
  const trimmed = query.value.trim().toLowerCase();
  for (const t of [...w.topics].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (trimmed && !t.title.toLowerCase().includes(trimmed)) continue;
    const index = t.pinned
      ? 0
      : t.updatedAt >= today.getTime()
        ? 1
        : t.updatedAt >= today.getTime() - 86400000
          ? 2
          : 3;
    sections[index].rows.push(t);
  }
  return sections.filter((s) => s.rows.length);
});
const drafts = computed(() => {
  const entries = new Map<string, { prompt: string; body: string; ref?: string }>();
  for (const [offset, m] of visibleMessages.value.entries()) {
    const i = range.value.start + offset;
    if (m.role !== 'assistant' || m.status !== 'done') continue;
    const block = /```(?:prompt|image-prompt|生图提示词)\s*\n([\s\S]*?)```/i.exec(m.text);
    const prompt = block?.[1]?.trim();
    if (!prompt && (m.agent !== 'visual' || m.text.length > AI_PROMPT_LIMIT)) continue;
    const ref = w.conversation[i - 1]?.attachments[0];
    entries.set(m.id, {
      prompt: prompt || m.text,
      body: block ? m.text.replace(block[0], '').trim() : '',
      ref,
    });
  }
  return entries;
});
function setAgent(id: AiAgent) {
  w.current.agent = id;
  w.remember(w.current, true);
}
function newTopic() {
  query.value = '';
  search.value = false;
  w.addTopic();
}
function startRename() {
  editing.value = true;
  title.value = w.current.title;
}
function finishRename() {
  if (title.value.trim()) {
    w.current.title = title.value.trim().slice(0, 128);
    w.remember(w.current, true);
  }
  editing.value = false;
}
function togglePin() {
  w.current.pinned = !w.current.pinned;
  w.remember(w.current, true);
}
function typing(text: string) {
  w.current.draft = text;
  w.remember(w.current);
}
function sendKey(event: KeyboardEvent) {
  if (!event.isComposing && event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void w.post();
  }
}
async function chooseFiles() {
  const input = picker.value;
  if (!input) return;
  const files = Array.from((await input.files()) ?? []);
  await input.clear();
  await w.upload('chat', files);
}
function extract(msg: AiMessage) {
  const selection = window.getSelection();
  const el = selection?.anchorNode?.parentElement?.closest('[data-message]');
  const range =
    el?.getAttribute('data-message') === msg.id &&
    selection?.focusNode &&
    el.contains(selection.focusNode)
      ? selection.toString().trim()
      : '';
  const draft = drafts.value.get(msg.id);
  w.openImage(range || draft?.prompt || msg.text, draft?.ref ? [draft.ref] : [], msg.topicId);
}
function historyItem(id: string) {
  w.preferences.activeCreationId = id;
  historyOpen.value = false;
  w.go('studio');
}
function onDrop(event: DragEvent) {
  void w.upload('chat', Array.from(event.dataTransfer?.files || []));
}
watch(
  () => [w.active, w.view, w.current.id],
  () => {
    historyOpen.value = false;
    lightbox.value = '';
    editing.value = false;
  }
);
</script>
<template>
  <section
    class="workspace chat-workspace"
    :class="{ 'has-drawer': w.drawer && w.view === 'chat', 'is-collapsed': w.collapsed }"
  >
    <gt-button
      variant="ghost"
      v-if="w.drawer && w.narrow"
      class="action scrim"
      aria-label="关闭侧栏"
      @click="w.drawer = false"
    />
    <aside class="rail chat-rail" aria-label="话题" :inert="w.narrow && !w.drawer">
      <div class="rail-top">
        <gt-select
          v-if="!w.collapsed || w.narrow"
          id="assistant"
          aria-label="助手"
          :options="agentOptions"
          :value="w.current.agent"
          @gt-change="setAgent($event.detail.value)"
          ><component :is="icons[w.current.agent]" slot="prefix" class="ico"
        /></gt-select>
        <gt-icon-button v-else aria-label="选择助手" @click="w.toggleAside"
          ><component :is="icons[w.current.agent]" class="ico"
        /></gt-icon-button>
        <div class="new-topic">
          <gt-button
            v-if="!w.collapsed || w.narrow"
            id="fresh"
            size="sm"
            variant="primary"
            @click="newTopic"
            ><SquarePen slot="prefix" class="ico" />新建话题</gt-button
          >
          <gt-icon-button v-else size="sm" variant="primary" aria-label="新建话题" @click="newTopic"
            ><SquarePen class="ico"
          /></gt-icon-button>
          <gt-icon-button
            size="sm"
            id="search"
            variant="secondary"
            aria-label="搜索话题"
            :active="search"
            @click="
              w.collapsed = false;
              search = !search;
              query = '';
            "
            ><X v-if="search" class="ico" /><Search v-else class="ico"
          /></gt-icon-button>
        </div>
        <gt-input
          v-if="search && (!w.collapsed || w.narrow)"
          size="sm"
          aria-label="按标题搜索"
          placeholder="按标题搜索"
          :value="query"
          @gt-input="query = $event.detail.value"
        />
      </div>
      <div class="topic-scroll">
        <div v-for="g in groups" :key="g.label" class="topic-group">
          <h3>{{ g.label }}</h3>
          <gt-button
            variant="ghost"
            v-for="t in g.rows"
            :key="t.id"
            class="action rail-item"
            :class="{ selected: t.id === w.current.id }"
            :title="t.title"
            @click="w.selectTopic(t.id)"
            @dblclick="startRename"
          >
            <Pin v-if="t.pinned" class="ico" /><MessageSquare v-else class="ico" /><span>{{
              t.title
            }}</span>
            <i v-if="waiting.has(t.id)" class="pulse" />
          </gt-button>
        </div>
        <p v-if="!groups.length" class="small empty-slot">没有匹配的话题</p>
      </div>
      <div v-if="!w.collapsed || w.narrow" class="topic-edit">
        <gt-icon-button
          size="sm"
          :aria-label="w.current.pinned ? '取消置顶' : '置顶话题'"
          @click="togglePin"
          ><PinOff v-if="w.current.pinned" class="ico" /><Pin v-else class="ico"
        /></gt-icon-button>
        <gt-icon-button size="sm" aria-label="重命名话题" @click="startRename"
          ><Pencil class="ico"
        /></gt-icon-button>
        <div class="grow" />
        <gt-icon-button size="sm" aria-label="删除话题" @click="w.removeTopic(w.current)"
          ><Trash2 class="ico"
        /></gt-icon-button>
      </div>
      <div class="rail-foot">
        <gt-button
          variant="ghost"
          class="action rail-item"
          title="创作记录"
          @click="historyOpen = true"
        >
          <History class="ico" /><span>创作记录</span><b>{{ w.results.length }}</b>
        </gt-button>
      </div>
    </aside>
    <main
      class="stage chat-stage ui-glass-surface"
      :inert="w.narrow && w.drawer"
      @dragover.prevent
      @drop.prevent="onDrop"
    >
      <div class="mobilebar">
        <gt-icon-button size="sm" aria-label="话题列表" @click="w.toggleAside"
          ><PanelLeft class="ico" /></gt-icon-button
        ><span>{{ w.current.title }}</span>
        <div class="grow" />
        <gt-select
          v-if="w.chatOptions.length"
          size="sm"
          aria-label="对话模型"
          placeholder="选择模型"
          :value="w.chatModel?.value ?? ''"
          :options="w.chatOptions"
          @gt-change="w.chooseChat($event.detail.value)"
        />
      </div>
      <div
        ref="log"
        class="scroll-log"
        tabindex="0"
        @scroll.passive="onScroll"
        @wheel.passive="gesture"
        @touchmove.passive="gesture"
        @keydown.up="gesture"
        @keydown.page-up="gesture"
        @pointerdown.self="gesture"
      >
        <div class="reading" ref="content">
          <div v-if="range.before" :style="{ height: range.before + 'px' }" aria-hidden="true" />
          <div v-if="!w.conversation.length" class="empty-chat">
            <em class="avatar"><component :is="icons[w.current.agent]" class="ico" /></em>
            <h2>{{ !w.chatOptions.length ? '开始使用 AI 工作台' : AI_AGENTS[w.current.agent] }}</h2>
            <p>
              {{
                !w.chatOptions.length
                  ? '先配置一个对话服务，或直接进入生图。'
                  : '输入你的问题，也可以添加图片。'
              }}
            </p>
            <div class="empty-actions">
              <gt-button
                v-if="!w.chatOptions.length"
                variant="primary"
                size="sm"
                @click="w.go('service')"
                ><SettingsIcon class="ico" slot="prefix" />配置模型</gt-button
              >
              <gt-button size="sm" @click="w.go('studio')"
                ><Picture class="ico" slot="prefix" />打开生图</gt-button
              >
            </div>
          </div>
          <article v-for="m in visibleMessages" v-measure :key="m.id" :data-message="m.id">
            <div v-if="m.role === 'user'" class="bubble">
              <div v-if="m.attachments.length" class="inline-pics">
                <gt-button
                  class="action"
                  variant="ghost"
                  v-for="id in m.attachments"
                  :key="id"
                  title="查看图片"
                  @click="lightbox = id"
                >
                  <AssetImage :id="id" thumbnail />
                </gt-button>
              </div>
              {{ m.text }}
            </div>
            <div v-else class="answer">
              <div class="author">
                <em class="avatar"><component :is="icons[m.agent]" class="ico" /></em
                ><b>{{ AI_AGENTS[m.agent] }}</b
                ><small>{{ m.providerName }} · {{ m.modelName }}</small
                ><time>{{ stamp.format(m.createdAt) }}</time
                ><small v-if="m.usage?.totalTokens">{{ m.usage.totalTokens }} tokens</small>
              </div>
              <div class="answer-body">
                <p v-if="m.status === 'running'" class="streaming">
                  {{ m.text || '正在等待回复…' }}
                </p>
                <MarkdownAnswer v-else-if="m.text" :text="drafts.get(m.id)?.body ?? m.text" />
                <div v-if="drafts.has(m.id)" class="draft-card">
                  <gt-button
                    variant="ghost"
                    v-if="drafts.get(m.id)?.ref"
                    class="action draft-art"
                    title="查看参考图"
                    @click="lightbox = drafts.get(m.id)!.ref!"
                  >
                    <AssetImage :id="drafts.get(m.id)!.ref!" thumbnail />
                  </gt-button>
                  <section>
                    <div class="draft-heading">
                      <Picture class="ico" /><b>生图草稿</b>
                      <div class="grow" />
                      <small>{{ drafts.get(m.id)?.ref ? '含参考图' : '仅文字' }}</small>
                    </div>
                    <p>{{ drafts.get(m.id)?.prompt }}</p>
                    <div class="draft-actions">
                      <gt-button variant="primary" size="sm" @mousedown.prevent @click="extract(m)"
                        ><WandSparkles class="ico" slot="prefix" />打开生图</gt-button
                      >
                      <gt-button size="sm" variant="ghost" @click="w.copy(drafts.get(m.id)!.prompt)"
                        ><Copy class="ico" slot="prefix" />复制提示词</gt-button
                      >
                    </div>
                  </section>
                </div>
                <p v-if="m.error || m.status === 'stopped'" class="warning" role="status">
                  {{ m.error || '已停止回复。' }}
                </p>
                <div v-if="m.status !== 'running'" class="message-tools">
                  <gt-icon-button
                    v-if="m.text"
                    size="sm"
                    aria-label="复制回复"
                    @click="w.copy(m.text)"
                    ><Copy class="ico"
                  /></gt-icon-button>
                  <gt-icon-button
                    v-if="m.id === w.conversation.at(-1)?.id"
                    size="sm"
                    aria-label="重新生成"
                    @click="w.post(m)"
                    ><RefreshCw class="ico"
                  /></gt-icon-button>
                  <gt-icon-button
                    v-if="m.text"
                    size="sm"
                    aria-label="有帮助"
                    :active="m.liked"
                    @click="w.like(m)"
                    ><ThumbsUp class="ico"
                  /></gt-icon-button>
                  <gt-button
                    variant="ghost"
                    v-if="m.text && !drafts.has(m.id)"
                    class="action link"
                    @mousedown.prevent
                    @click="extract(m)"
                  >
                    <ImagePlus class="ico" />转到生图
                  </gt-button>
                </div>
              </div>
            </div>
          </article>
          <div v-if="range.after" :style="{ height: range.after + 'px' }" aria-hidden="true" />
        </div>
      </div>
      <div class="dock reading">
        <gt-icon-button
          v-if="!position.nearBottom"
          size="sm"
          class="to-bottom"
          variant="secondary"
          aria-label="回到最新消息"
          @click="bottom"
          ><ArrowDown class="ico"
        /></gt-icon-button>
        <div class="composer" @paste="w.paste('chat', $event)">
          <div class="thumbs" v-if="w.current.attachments.length">
            <gt-button
              variant="ghost"
              v-for="(id, i) in w.current.attachments"
              class="action refshot"
              :key="id"
              title="移除附件"
              @click="
                w.current.attachments.splice(i, 1);
                w.remember(w.current, true);
              "
            >
              <AssetImage :id="id" thumbnail /><X class="ico" />
            </gt-button>
          </div>
          <gt-textarea
            id="ask"
            :rows="2"
            resize="none"
            :maxlength="AI_TEXT_LIMIT"
            aria-label="输入消息"
            placeholder="输入你的问题，或粘贴一张参考图…"
            :value="w.current.draft"
            @gt-input="typing($event.detail.value)"
            @keydown="sendKey"
          />
          <div class="tools">
            <gt-file-input
              hidden
              multiple
              accept="image/png,image/jpeg,image/webp"
              ref="picker"
              @gt-change="chooseFiles"
            />
            <gt-icon-button
              size="sm"
              id="attach"
              aria-label="添加图片"
              :disabled="w.importing"
              @click="picker?.click()"
              ><Paperclip class="ico" /></gt-icon-button
            ><span class="vline" />
            <gt-button
              variant="ghost"
              class="action link"
              @click="w.openImage(w.current.draft, w.current.attachments)"
            >
              <ImagePlus class="ico" />转到生图
            </gt-button>
            <div class="grow" />
            <template v-if="w.running"
              ><small>正在回复</small
              ><gt-icon-button size="sm" aria-label="停止回复" @click="w.stop(w.running.id)"
                ><SquareStop class="ico" /></gt-icon-button
            ></template>
            <template v-else-if="w.chatModel"
              ><small>Enter 发送</small
              ><gt-icon-button
                id="send"
                size="sm"
                shape="circle"
                variant="primary"
                aria-label="发送"
                :disabled="
                  w.sending ||
                  w.importing ||
                  (!w.current.draft.trim() && !w.current.attachments.length)
                "
                @click="w.post()"
                ><ArrowUp class="ico" /></gt-icon-button
            ></template>
            <gt-button
              variant="ghost"
              class="action link"
              v-else-if="!w.chatOptions.length"
              @click="w.go('service')"
            >
              配置模型
            </gt-button>
            <span v-else class="small">请选择模型</span>
          </div>
        </div>
      </div>
    </main>
    <gt-dialog
      v-if="w.active && w.view === 'chat' && (editing || historyOpen || lightbox)"
      :open="true"
      aria-label="话题操作"
      @gt-open-change="
        editing = false;
        lightbox = '';
        historyOpen = false;
      "
    >
      <div slot="header" class="ai-workbench-overlay">
        <div class="dialog-head">
          <h2>{{ editing ? '重命名话题' : lightbox ? '查看原图' : '创作记录' }}</h2>
        </div>
      </div>
      <div class="ai-workbench-overlay">
        <div class="dialog-body">
          <gt-input
            v-if="editing"
            aria-label="话题标题"
            :value="title"
            @gt-input="title = $event.detail.value"
            @keydown.enter="finishRename"
          />
          <AssetImage v-else-if="lightbox" class="lightbox" :id="lightbox" />
          <div v-else-if="w.results.length" class="pick-grid">
            <gt-button
              class="action"
              variant="ghost"
              v-for="r in w.results.slice(0, 30)"
              :key="r.id"
              @click="historyItem(r.id)"
            >
              <AssetImage :id="r.assetId!" thumbnail /><span>{{ r.prompt.slice(0, 20) }}</span>
            </gt-button>
          </div>
          <p v-else>还没有作品，生成的图片会显示在这里。</p>
        </div>
      </div>
      <div slot="footer" class="ai-workbench-overlay">
        <div class="dialog-foot">
          <div class="grow" />
          <gt-button
            size="sm"
            @click="
              editing = false;
              historyOpen = false;
              lightbox = '';
            "
            >关闭</gt-button
          >
          <gt-button
            v-if="editing"
            size="sm"
            variant="primary"
            :disabled="!title.trim()"
            @click="finishRename"
            ><Check slot="prefix" class="ico" />保存</gt-button
          >
          <gt-button v-else-if="lightbox" size="sm" variant="primary" @click="w.download(lightbox)"
            ><Download slot="prefix" class="ico" />保存原图</gt-button
          >
          <gt-button v-else variant="primary" size="sm" @click="w.go('studio')">进入生图</gt-button>
        </div>
      </div>
    </gt-dialog>
  </section>
</template>
