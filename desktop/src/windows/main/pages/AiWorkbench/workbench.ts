import {
  computed,
  inject,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  provide,
  reactive,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
} from 'vue';
import {
  AI_MAX_IMAGE_BYTES,
  AI_MAX_REFERENCES,
  AI_PROMPT_LIMIT,
  type AiAsset,
  type AiCreation,
  type AiEvent,
  type AiImageDraft,
  type AiMessage,
  type AiPreferences,
  type AiProvider,
  type AiSnapshot,
  type AiTopic,
  type AiWorkbenchApi,
} from '@/contracts/ai_workbench';
import {
  availableModels,
  defaultPreferences,
  modelRefKey,
  normalizeImageDraft,
} from '@/shared/ai-workbench/models';
export type View = 'chat' | 'studio' | 'service';
type Notice = { title: string; body: string; accept: string; resolve: (value: boolean) => void };
export function copyValue<T>(item: T): T {
  return JSON.parse(JSON.stringify(item));
}
export function friendly(error: unknown) {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method [^:]*:[^']*': (?:Error: )?/, '')
    .replace(/^Error: /, '');
}
export function makeTopic(prev?: AiTopic): AiTopic {
  return {
    id: crypto.randomUUID(),
    title: '新话题',
    agent: prev?.agent ?? 'general',
    model: prev?.model,
    attachments: [],
    draft: '',
    updatedAt: Date.now(),
    pinned: false,
  };
}
export function createWorkbench(api: AiWorkbenchApi) {
  const view = ref<View>('chat'),
    backPage = ref<View>('chat');
  const providers = ref<AiProvider[]>([]),
    topics = ref<AiTopic[]>([]),
    messages = ref<AiMessage[]>([]),
    creations = ref<AiCreation[]>([]);
  const assets = reactive(new Map<string, AiAsset>());
  const preferences = ref<AiPreferences>(defaultPreferences());
  const current = computed(
    () => topics.value.find((t) => t.id === preferences.value.topicId) ?? topics.value[0]
  );
  const studio = computed(() => preferences.value.studio);
  const ready = ref(false),
    opening = ref(false),
    failure = ref(''),
    active = ref(true),
    toast = ref('');
  const notice = shallowRef<Notice>(),
    drawer = ref(false),
    collapsed = ref(false),
    narrow = ref(window.innerWidth < 860);
  const importing = ref(false),
    sending = ref(false),
    generating = ref(false);
  const chatOptions = computed(() => availableModels(providers.value, 'chat'));
  const imageOptions = computed(() => availableModels(providers.value, 'image'));
  const chatModel = computed(() =>
    chatOptions.value.find((o) => o.value === modelRefKey(current.value?.model))
  );
  const imageModel = computed(() =>
    imageOptions.value.find((o) => o.value === modelRefKey(studio.value.model))
  );
  const conversation = computed(() =>
    messages.value.filter((m) => m.topicId === current.value?.id)
  );
  const running = computed(() => conversation.value.find((m) => m.status === 'running'));
  const pending = computed(() => creations.value.find((i) => i.status === 'running'));
  const results = computed(() => creations.value.filter((c) => c.status === 'done' && c.assetId));
  const selected = computed(
    () => results.value.find((c) => c.id === preferences.value.activeCreationId) ?? results.value[0]
  );
  const lastError = computed(() => (creations.value[0]?.error ? creations.value[0] : undefined));
  const topicTimers = new Map<string, number>();
  let toastTimer: number | undefined,
    prefTimer: number | undefined,
    off: (() => void) | undefined,
    mounted = true,
    revision = 0;
  function inform(text: string) {
    toast.value = text;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.value = ''), 3500);
  }
  function complain(error: unknown) {
    inform(friendly(error));
  }
  function confirmAction(title: string, body: string, accept = '确认') {
    decide(false);
    return new Promise<boolean>((resolve) => {
      notice.value = { title, body, accept, resolve };
    });
  }
  function decide(value: boolean) {
    notice.value?.resolve(value);
    notice.value = undefined;
  }
  function go(page: View) {
    if (page === 'service' && view.value !== 'service') backPage.value = view.value;
    view.value = page;
    drawer.value = false;
  }
  function resize() {
    narrow.value = window.innerWidth < 860;
    if (!narrow.value) drawer.value = false;
  }
  function toggleAside() {
    if (narrow.value) drawer.value = !drawer.value;
    else collapsed.value = !collapsed.value;
  }
  function remember(t: AiTopic, immediate = false) {
    clearTimeout(topicTimers.get(t.id));
    const persist = () => {
      topicTimers.delete(t.id);
      void api.saveTopic(copyValue(t)).catch(complain);
    };
    if (immediate) persist();
    else topicTimers.set(t.id, window.setTimeout(persist, 220));
  }
  function savePrefs() {
    clearTimeout(prefTimer);
    prefTimer = undefined;
    if (ready.value) void api.savePreferences(copyValue(preferences.value)).catch(complain);
  }
  watch(
    preferences,
    () => {
      if (!ready.value) return;
      clearTimeout(prefTimer);
      prefTimer = window.setTimeout(savePrefs, 220);
    },
    { deep: true }
  );
  function flush() {
    for (const t of topics.value) if (topicTimers.has(t.id)) remember(t, true);
    if (prefTimer != null) savePrefs();
  }
  function selectTopic(id: string) {
    preferences.value.topicId = id;
    go('chat');
  }
  function addTopic() {
    const t = makeTopic(current.value);
    if (!t.model) t.model = chatOptions.value[0]?.ref;
    topics.value.unshift(t);
    remember(t, true);
    selectTopic(t.id);
    return t.id;
  }
  async function removeTopic(t: AiTopic) {
    if (
      !(await confirmAction(
        '删除话题？',
        '将删除“' + t.title + '”的消息和草稿。创作记录中的图片会保留。',
        '删除话题'
      ))
    )
      return;
    clearTimeout(topicTimers.get(t.id));
    topicTimers.delete(t.id);
    try {
      flush();
      const removed = await api.removeTopic(t.id);
      removed.forEach((id) => assets.delete(id));
      topics.value = topics.value.filter((x) => x.id !== t.id);
      messages.value = messages.value.filter((x) => x.topicId !== t.id);
      creations.value.forEach((c) => {
        if (c.topicId === t.id) c.topicId = undefined;
      });
      if (studio.value.topicId === t.id) studio.value.topicId = undefined;
      if (!topics.value.length) addTopic();
      else if (preferences.value.topicId === t.id) preferences.value.topicId = topics.value[0].id;
    } catch (e) {
      complain(e);
    }
  }
  async function removeCreation(item: AiCreation) {
    if (
      !(await confirmAction(
        '删除创作记录？',
        '删除这条记录以及仅由它使用的图片。对话、草稿和其他版本仍在使用的图片会保留。',
        '删除记录'
      ))
    )
      return;
    flush();
    try {
      const removed = await api.removeCreation(item.id);
      removed.forEach((id) => assets.delete(id));
      creations.value = creations.value.filter((c) => c.id !== item.id);
      if (preferences.value.activeCreationId === item.id)
        preferences.value.activeCreationId = undefined;
      inform('已删除创作记录。');
    } catch (e) {
      complain(e);
    }
  }
  function chooseChat(value: string) {
    if (!current.value) return;
    current.value.model = chatOptions.value.find((o) => o.value === value)?.ref;
    remember(current.value, true);
  }
  function chooseImage(value: string) {
    const opt = imageOptions.value.find((o) => o.value === value);
    if (!opt) return;
    preferences.value.studio = normalizeImageDraft(studio.value, opt.provider, opt.model);
  }
  function onSaved(rows: AiProvider[]) {
    providers.value = rows;
    if (!current.value.model && chatOptions.value[0]) chooseChat(chatOptions.value[0].value);
    if (!studio.value.model && imageOptions.value[0]) chooseImage(imageOptions.value[0].value);
  }
  function composeSize(ids: string[]) {
    return ids.reduce((total, k) => total + (assets.get(k)?.size ?? 0), 0);
  }
  function attach(to: 'chat' | 'studio', id: string) {
    const topic = current.value;
    const ids = to === 'chat' ? topic.attachments : studio.value.references;
    if (ids.includes(id)) {
      inform('已在所选图片中。');
      return false;
    }
    if (ids.length >= AI_MAX_REFERENCES || composeSize([...ids, id]) > AI_MAX_IMAGE_BYTES) {
      inform('最多添加 3 张图片，总大小不超过 20 MB。');
      return false;
    }
    ids.push(id);
    if (to === 'chat') remember(topic, true);
    return true;
  }
  async function upload(to: 'chat' | 'studio', files: File[]) {
    if (importing.value || !files.length) return;
    const t = current.value,
      ids = to === 'chat' ? t.attachments : studio.value.references;
    if (
      ids.length + files.length > AI_MAX_REFERENCES ||
      composeSize(ids) + files.reduce((sum, f) => sum + f.size, 0) > AI_MAX_IMAGE_BYTES
    ) {
      inform('最多添加 3 张图片，总大小不超过 20 MB。');
      return;
    }
    importing.value = true;
    try {
      for (const file of files) {
        if (!/^(image\/(png|jpeg|webp))$/i.test(file.type))
          throw Error('仅支持 PNG、JPEG 和 WebP 图片。');
        const asset = await api.importImage({
          name: file.name,
          bytes: new Uint8Array(await file.arrayBuffer()),
        });
        assets.set(asset.id, asset);
        if (ids.length < AI_MAX_REFERENCES && composeSize(ids) + asset.size <= AI_MAX_IMAGE_BYTES) {
          ids.push(asset.id);
          if (to === 'chat' && topics.value.includes(t)) remember(t, true);
        }
      }
    } catch (e) {
      complain(e);
    } finally {
      importing.value = false;
    }
  }
  function paste(to: 'chat' | 'studio', e: ClipboardEvent) {
    const files = Array.from(e.clipboardData?.files || []);
    if (!files.length) return;
    e.preventDefault();
    void upload(to, files);
  }
  async function download(id: string) {
    try {
      if (await api.exportImage(id)) inform('原图已保存。');
    } catch (e) {
      complain(e);
    }
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      inform('已复制到剪贴板。');
    } catch {
      inform('复制失败，请手动选择文字。');
    }
  }
  function openImage(prompt: string, refs: string[] = [], topicId = current.value.id) {
    if (pending.value) {
      go('studio');
      inform('已有图片正在生成，未覆盖现有参数。');
      return;
    }
    if (prompt.length > AI_PROMPT_LIMIT) {
      inform('选定的文字超过提示词长度，请缩短选择范围。');
      return;
    }
    if (composeSize(refs) > AI_MAX_IMAGE_BYTES) {
      inform('参考图过大，请先压缩。');
      return;
    }
    Object.assign(studio.value, { topicId, prompt, references: [...refs] });
    go('studio');
    if (narrow.value) drawer.value = true;
  }
  function reuse(c: AiCreation) {
    if (pending.value) return;
    const draft: AiImageDraft = {
      model: c.model,
      format: c.format,
      quality: c.quality,
      topicId: c.topicId,
      prompt: c.prompt,
      references: [...c.references],
    };
    preferences.value.studio = copyValue(draft);
    if (narrow.value) drawer.value = true;
    inform(imageModel.value ? '已载入参数，尚未提交。' : '原模型不可用，请重新选择。');
  }
  function backWithImage(c: AiCreation) {
    if (!c.assetId) return;
    if (c.topicId && topics.value.some((t) => t.id === c.topicId)) selectTopic(c.topicId);
    else go('chat');
    if (attach('chat', c.assetId)) inform('已放入输入框，尚未发送。');
  }
  async function post(retry?: AiMessage) {
    if (sending.value || running.value || importing.value) return;
    const t = current.value,
      opt = chatModel.value;
    if (!opt) {
      go('service');
      return;
    }
    const prev = retry ? conversation.value.at(-2) : undefined;
    const images = prev?.attachments ?? t.attachments;
    if (!retry && !t.draft.trim() && !images.length) return;
    if (images.length && !opt.model.capabilities.includes('vision')) {
      inform('此模型不能读图，请选择支持图片的模型。');
      return;
    }
    const context = conversation.value.filter((m) => m.status === 'done').slice(-24);
    const changed = context.some(
      (m) => m.model.providerId !== opt.provider.id || m.serviceUrl !== opt.provider.baseUrl
    );
    if (images.length || changed || retry) {
      const confirm = await confirmAction(
        retry ? '重新生成最后一条回复？' : '确认发送范围',
        '接收方为 ' +
          opt.provider.name +
          '（' +
          new URL(opt.provider.baseUrl).host +
          '） / ' +
          opt.model.name +
          '。将发送本次内容' +
          (images.length ? '、' + images.length + ' 张所选图片' : '') +
          '和本话题最近的文字上下文。不会自动上传历史图片。' +
          (retry ? '此次请求会替换上一条回复，可能再次计费。' : ''),
        retry ? '重新生成' : '发送'
      );
      if (!confirm) return;
    }
    sending.value = true;
    clearTimeout(topicTimers.get(t.id));
    topicTimers.delete(t.id);
    try {
      await api.send(copyValue({ topic: t, model: opt.ref, retry: retry?.id }));
    } catch (e) {
      complain(e);
      remember(t, true);
    } finally {
      sending.value = false;
    }
  }
  async function like(message: AiMessage) {
    try {
      const value = !message.liked;
      await api.like(message.id, value);
      message.liked = value;
    } catch (e) {
      complain(e);
    }
  }
  async function generate() {
    if (pending.value || generating.value || importing.value) return;
    const opt = imageModel.value;
    if (!opt) {
      go('service');
      return;
    }
    const draft = copyValue(studio.value);
    if (!draft.prompt.trim()) {
      inform('请先填写提示词。');
      return;
    }
    if (draft.references.length && !opt.model.capabilities.includes('edit')) {
      inform('该模型只支持文生图。');
      return;
    }
    const target = opt.provider.name + '（' + new URL(opt.provider.baseUrl).host + '）';
    if (
      !(await confirmAction(
        '确认生成 1 张图片',
        target +
          ' / ' +
          opt.model.name +
          ' · ' +
          draft.format +
          ' · ' +
          draft.quality +
          '。仅提交当前提示词和 ' +
          draft.references.length +
          ' 张参考图。服务商可能计费，停止接收不保证免单。',
        '确认生成'
      ))
    )
      return;
    generating.value = true;
    try {
      await api.generate(draft);
    } catch (e) {
      complain(e);
    } finally {
      generating.value = false;
    }
  }
  async function stop(id: string) {
    try {
      await api.stop(id);
    } catch (e) {
      complain(e);
    }
  }
  function update(e: AiEvent) {
    if (e.revision <= revision) return;
    revision = e.revision;
    if (e.kind === 'delta') {
      const msg = messages.value.find((m) => m.id === e.id);
      if (msg) msg.text += e.text;
      return;
    }
    if (e.topic) {
      const t = topics.value.find((v) => v.id === e.topic?.id);
      if (t) Object.assign(t, e.topic);
      else topics.value.unshift(e.topic);
    }
    if (e.messages)
      for (const m of e.messages) {
        const i = messages.value.findIndex((row) => row.id === m.id);
        if (i === -1) messages.value.push(m);
        else messages.value[i] = m;
      }
    if (e.asset) assets.set(e.asset.id, e.asset);
    if (e.creation) {
      const c = e.creation,
        i = creations.value.findIndex((v) => v.id === c.id);
      if (i === -1) creations.value.unshift(c);
      else creations.value[i] = c;
      if (c.status === 'done') {
        preferences.value.activeCreationId = c.id;
        if (view.value !== 'studio') inform('图片已生成，可在创作记录中查看。');
      }
    }
  }
  function restore(data: AiSnapshot) {
    revision = data.revision;
    providers.value = data.providers;
    topics.value = data.topics;
    messages.value = data.messages;
    creations.value = data.creations;
    assets.clear();
    for (const asset of data.assets) assets.set(asset.id, asset);
    preferences.value = data.preferences;
    if (!topics.value.length) addTopic();
    if (!current.value.model && chatOptions.value[0]) chooseChat(chatOptions.value[0].value);
    if (!studio.value.model && imageOptions.value[0]) chooseImage(imageOptions.value[0].value);
  }
  let generation = 0;
  async function open() {
    if (opening.value) return;
    const epoch = ++generation;
    let syncing = true;
    opening.value = true;
    failure.value = '';
    const queue: AiEvent[] = [];
    try {
      if (!api) throw Error('无法访问工作台，请从主窗口打开。');
      off?.();
      off = api.onEvent((e) => {
        if (syncing) queue.push(e);
        else update(e);
      });
      const data = await api.open();
      if (!mounted || generation !== epoch) return;
      restore(data);
      syncing = false;
      ready.value = true;
      queue.forEach(update);
    } catch (e) {
      if (generation !== epoch) return;
      off?.();
      ready.value = false;
      failure.value = friendly(e);
    } finally {
      if (generation === epoch) opening.value = false;
    }
  }
  function deactivate() {
    active.value = false;
    generation++;
    opening.value = false;
    off?.();
    off = undefined;
    drawer.value = false;
    decide(false);
    flush();
  }
  onMounted(() => {
    window.addEventListener('resize', resize);
    window.addEventListener('pagehide', flush);
    void open();
  });
  onActivated(() => {
    if (!active.value) void open();
    active.value = true;
    resize();
  });
  onDeactivated(deactivate);
  onBeforeUnmount(() => {
    mounted = false;
    deactivate();
    off?.();
    window.removeEventListener('resize', resize);
    window.removeEventListener('pagehide', flush);
    clearTimeout(toastTimer);
  });
  return reactive({
    api,
    view,
    backPage,
    active,
    ready,
    failure,
    opening,
    open,
    providers,
    topics,
    messages,
    assets,
    preferences,
    creations,
    studio,
    current,
    notice,
    drawer,
    collapsed,
    narrow,
    toast,
    importing,
    sending,
    generating,
    chatOptions,
    imageOptions,
    chatModel,
    imageModel,
    conversation,
    running,
    pending,
    results,
    selected,
    lastError,
    go,
    inform,
    complain,
    confirmAction,
    decide,
    toggleAside,
    chooseChat,
    chooseImage,
    addTopic,
    removeTopic,
    removeCreation,
    selectTopic,
    remember,
    onSaved,
    attach,
    upload,
    paste,
    download,
    copy,
    openImage,
    reuse,
    backWithImage,
    post,
    like,
    generate,
    stop,
  });
}
const context: InjectionKey<ReturnType<typeof createWorkbench>> = Symbol('AiWorkbench');
export function provideWorkbench() {
  const w = createWorkbench(window.aiWorkbenchApi!);
  provide(context, w);
  return w;
}
export function useWorkbench() {
  const w = inject(context);
  if (!w) throw Error('工作台未初始化');
  return w;
}
