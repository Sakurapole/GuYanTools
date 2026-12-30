<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Terminal } from '@xterm/xterm';
import type { AppSurfaceMode } from '@/contracts/app_config';
import type { ILink, ILinkProvider } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import type { ISearchOptions, ISearchResultChangeEvent } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import { ImageAddon } from '@xterm/addon-image';
import type { TerminalRendererMode } from '@/contracts/terminal';
import type { BackgroundStyleConfig } from '@/contracts/background';
import { eventMatchesAccelerator } from '@/shared/shortcuts';
import { useContextMenu } from '@/windows/main/composables/useContextMenu';
import type { ContextMenuItem } from '@/windows/main/composables/useContextMenu';
import { notifyError } from '@/windows/main/composables/useInAppNotification';
import UiButton from '@/windows/main/components/ui/UiButton.vue';
import { resolveScheme } from './terminal-themes';
import { restoreTerminalViewport } from './terminal-viewport-lifecycle';
import {
  setTerminalReplayInputSuppressed,
  shouldSuppressTerminalResponses,
} from './terminal-buffer-replay';
import {
  BoundedTerminalWriteQueue,
  terminalOutputDelta,
} from '@/windows/main/composables/terminal-output-buffer';
import {
  findTerminalPathLinks,
  resolveTerminalPath,
  terminalBufferLineIndex,
  terminalLinkRange,
} from './terminal-path-links';
import '@xterm/xterm/css/xterm.css';

const props = withDefaults(
  defineProps<{
    sessionId: string;
    buffer: string;
    /** A freshly created shell may already be waiting for a live terminal response. */
    claimSessionStart?: (sessionId: string) => boolean;
    rendererMode: TerminalRendererMode;
    enableBell: boolean;
    enableSixel: boolean;
    colorSchemeId: string;
    surfaceMode?: AppSurfaceMode;
    /** Viewport background type */
    bgType?: 'color' | 'image' | 'video';
    /** Color / gradient CSS value */
    bgColor?: string;
    /** Image data-URL or path */
    bgImage?: string;
    /** Video data-URL or path */
    bgVideo?: string;
    /** Background CSS style overrides */
    bgStyle?: BackgroundStyleConfig;
    /**
     * Optional custom write handler for the terminal's stdin.
     * When provided (e.g. for SSH sessions), this is called instead of
     * window.terminalApi.write() so the data is routed to the SSH channel.
     */
    writeHandler?: (data: string) => void | Promise<void>;
    /**
     * Optional custom resize handler.
     * When provided (e.g. for SSH sessions), this is called instead of
     * window.terminalApi.resizeSession().
     */
    resizeHandler?: (cols: number, rows: number) => void | Promise<void>;
    /** Wait for animated layout changes to settle before reflowing xterm and the PTY. */
    resizeDelay?: number;
    outputPausedHandler?: (paused: boolean) => void | Promise<void>;
    streamingOutput?: boolean;
    autoFocus?: boolean;
    copyShortcut?: string;
    pasteShortcut?: string;
    fontFamily?: string;
    fontSize?: number;
    fontWeight?: number;
    enablePathLinks?: boolean;
    workingDirectory?: string;
  }>(),
  {
    bgType: 'color',
    claimSessionStart: undefined,
    surfaceMode: 'normal',
    bgColor: '',
    bgImage: '',
    bgVideo: '',
    bgStyle: () => ({}),
    writeHandler: undefined,
    resizeHandler: undefined,
    resizeDelay: 0,
    outputPausedHandler: undefined,
    streamingOutput: false,
    autoFocus: true,
    copyShortcut: 'CommandOrControl+Shift+C',
    pasteShortcut: 'CommandOrControl+Shift+V',
    fontFamily: 'Consolas, "Cascadia Mono", "JetBrains Mono", monospace',
    fontSize: 14,
    fontWeight: 400,
    enablePathLinks: false,
    workingDirectory: '',
  }
);

const emit = defineEmits<{
  rendererFallback: [mode: Exclude<TerminalRendererMode, 'webgl'>];
  searchResults: [value: ISearchResultChangeEvent];
  ready: [];
}>();

const hostRef = ref<HTMLElement | null>(null);
const { open: openContextMenu } = useContextMenu();
const hoveredViewportRow = ref<number | null>(null);
const hoveredLineText = ref('');
const hoveredSuggestion = ref('');
let terminal: Terminal | null = null;
let fitAddon: FitAddon | null = null;
let searchAddon: SearchAddon | null = null;
let searchResultsDisposable: { dispose: () => void } | null = null;
let pathLinksDisposable: { dispose: () => void } | null = null;
let resizeObserver: ResizeObserver | null = null;
let resizeTimer: number | undefined;
let lastRenderedBuffer = '';
let hasRenderedBuffer = false;
let wasmDecoderAvailability: Promise<boolean> | null = null;
const renderQueue = new BoundedTerminalWriteQueue();
let renderDrainScheduled = false;
let renderWriteInFlight = false;
let outputPaused = false;
// Historical buffers may contain Vim's terminal queries; never answer those back to the shell.
let suppressTerminalResponses = false;
const _TRANSPARENT_BG = 'rgba(0, 0, 0, 0)';
const COMMON_COMMANDS = [
  'cd',
  'clear',
  'code',
  'cargo',
  'git',
  'ls',
  'npm',
  'pnpm',
  'pwd',
  'python',
  'ssh',
  'uv',
];
const SEARCH_DECORATIONS: NonNullable<ISearchOptions['decorations']> = {
  matchBackground: '#334155',
  matchBorder: '#64748b',
  matchOverviewRuler: '#64748b',
  activeMatchBackground: '#f59e0b',
  activeMatchBorder: '#fbbf24',
  activeMatchColorOverviewRuler: '#f59e0b',
};

function hasParam(params: ReadonlyArray<number | number[]>, expected: number) {
  return params.some((param) =>
    Array.isArray(param) ? param.includes(expected) : param === expected
  );
}

function isTerminalFocused() {
  if (!terminal) {
    return false;
  }

  const activeElement = document.activeElement;
  return (
    activeElement === terminal.textarea ||
    (!!terminal.element && terminal.element.contains(activeElement))
  );
}

function isActiveTerminalInstance(value: Terminal) {
  return terminal === value;
}

async function canUseWasmDecoder() {
  if (wasmDecoderAvailability) {
    return wasmDecoderAvailability;
  }

  wasmDecoderAvailability = WebAssembly.compile(
    new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
  )
    .then(() => true)
    .catch((error) => {
      console.warn(
        '[TerminalViewport] WebAssembly decoder disabled by current CSP, sixel will be skipped:',
        error
      );
      return false;
    });

  return wasmDecoderAvailability;
}

const activeScheme = computed(() => resolveScheme(props.colorSchemeId));

function resolveTerminalTheme() {
  const theme = { ...activeScheme.value.theme };
  const textColor = props.bgStyle?.textColor?.trim();
  if (textColor) {
    theme.foreground = textColor;
    theme.cursor = textColor;
    theme.selectionForeground = textColor;
  }
  return theme;
}

/** Whether a user-defined background is active */
const hasCustomBg = computed(() => {
  if (props.bgType === 'image' && props.bgImage) return true;
  if (props.bgType === 'video' && props.bgVideo) return true;
  if (props.bgType === 'color' && props.bgColor) return true;
  return false;
});

/** Show video background layer */
const showVideo = computed(() => props.bgType === 'video' && !!props.bgVideo);
const backgroundSize = computed(() => props.bgStyle?.backgroundSize || 'cover');
const backgroundPosition = computed(() => props.bgStyle?.backgroundPosition || 'center');
const backgroundRepeat = computed(() => props.bgStyle?.backgroundRepeat || 'no-repeat');

const viewportInlineStyle = computed(() => {
  const schemeBackground = activeScheme.value.viewportBg;
  const style: Record<string, string> = {
    '--terminal-acrylic-bg': `color-mix(in srgb, ${schemeBackground} 82%, transparent)`,
  };

  if (!hasCustomBg.value) {
    style.backgroundColor =
      props.surfaceMode !== 'normal' ? 'var(--terminal-acrylic-bg)' : schemeBackground;
  }

  return style;
});

/**
 * Background layer that sits behind xterm.
 * This avoids using opacity on the whole terminal container, which would also
 * fade the terminal text and cursor.
 */
const backgroundLayerStyle = computed(() => {
  if (!hasCustomBg.value || showVideo.value) {
    return {};
  }

  const style: Record<string, string> = {};

  if (props.bgType === 'color' && props.bgColor) {
    style.background = props.bgColor;
  } else if (props.bgType === 'image' && props.bgImage) {
    style.backgroundImage = `url(${props.bgImage})`;
    style.backgroundSize = backgroundSize.value;
    style.backgroundPosition = backgroundPosition.value;
    style.backgroundRepeat = backgroundRepeat.value;
  }

  const opacity = props.bgStyle?.opacity;
  if (typeof opacity === 'number' && opacity < 1) {
    style.opacity = String(opacity);
  }

  return style;
});

const backgroundMemoKey = computed(() =>
  [
    props.bgType,
    props.bgColor,
    props.bgImage,
    props.bgVideo,
    backgroundSize.value,
    backgroundPosition.value,
    backgroundRepeat.value,
    String(props.bgStyle?.opacity ?? 1),
  ].join('::')
);

function toObjectFit(backgroundSizeValue?: string): 'contain' | 'cover' | 'fill' | 'none' {
  switch (backgroundSizeValue) {
    case 'contain':
      return 'contain';
    case '100% 100%':
      return 'fill';
    case 'auto':
      return 'none';
    default:
      return 'cover';
  }
}

const backgroundVideoStyle = computed(() => {
  const style: Record<string, string> = {
    objectFit: toObjectFit(props.bgStyle?.backgroundSize),
    objectPosition: props.bgStyle?.backgroundPosition || 'center',
  };
  const opacity = props.bgStyle?.opacity;
  if (typeof opacity === 'number' && opacity < 1) {
    style.opacity = String(opacity);
  }
  return style;
});

async function createTerminal() {
  const nextTerminal = new Terminal({
    allowProposedApi: true,
    fontFamily: props.fontFamily,
    fontSize: props.fontSize,
    fontWeight: props.fontWeight,
    cursorBlink: true,
    allowTransparency: true,
    scrollback: 10_000,
    convertEol: false,
    theme: resolveTerminalTheme(),
  });
  terminal = nextTerminal;
  syncBellStyle();

  fitAddon = new FitAddon();
  searchAddon = new SearchAddon();

  nextTerminal.loadAddon(fitAddon);
  nextTerminal.loadAddon(searchAddon);
  nextTerminal.loadAddon(new Unicode11Addon());
  searchResultsDisposable = searchAddon.onDidChangeResults((value) => {
    emit('searchResults', value);
  });

  if (props.enablePathLinks) {
    pathLinksDisposable = nextTerminal.registerLinkProvider(createPathLinkProvider(nextTerminal));
  }

  nextTerminal.parser.registerCsiHandler({ final: 'n' }, (params) => {
    if (!isActiveTerminalInstance(nextTerminal) || params[0] !== 6) {
      return false;
    }

    if (suppressTerminalResponses) {
      return true;
    }

    const row = nextTerminal.buffer.active.cursorY + 1;
    const col = nextTerminal.buffer.active.cursorX + 1;
    void writeToActiveSession(`\u001b[${row};${col}R`, 'respond to DSR request');
    return true;
  });

  nextTerminal.parser.registerCsiHandler({ prefix: '?', final: 'n' }, (params) => {
    if (!isActiveTerminalInstance(nextTerminal) || params[0] !== 6) {
      return false;
    }

    if (suppressTerminalResponses) {
      return true;
    }

    const row = nextTerminal.buffer.active.cursorY + 1;
    const col = nextTerminal.buffer.active.cursorX + 1;
    void writeToActiveSession(`\u001b[?${row};${col}R`, 'respond to DEC DSR request');
    return true;
  });

  nextTerminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => {
    if (!hasParam(params, 1004)) {
      return false;
    }

    const replayingBuffer = suppressTerminalResponses;
    if (replayingBuffer) {
      return false;
    }

    queueMicrotask(() => {
      if (
        replayingBuffer ||
        suppressTerminalResponses ||
        !isActiveTerminalInstance(nextTerminal) ||
        !isTerminalFocused()
      ) {
        return;
      }

      void writeToActiveSession('\u001b[I', 'report terminal focus state');
    });

    return false;
  });

  const canUseSixel = props.enableSixel && (await canUseWasmDecoder());
  if (!isActiveTerminalInstance(nextTerminal)) {
    return;
  }

  if (canUseSixel) {
    try {
      nextTerminal.loadAddon(
        new ImageAddon({
          enableSizeReports: true,
          sixelSupport: true,
          sixelScrolling: true,
        })
      );
    } catch (error) {
      console.warn('[TerminalViewport] Failed to load image addon:', error);
    }
  }

  if (!isActiveTerminalInstance(nextTerminal)) {
    return;
  }

  // WebGL renderer does NOT support allowTransparency;
  // skip it when a custom background is active so the standard renderer is used.
  if (!hasCustomBg.value && (props.rendererMode === 'webgl' || props.rendererMode === 'auto')) {
    try {
      nextTerminal.loadAddon(new WebglAddon());
    } catch (error) {
      console.warn('[TerminalViewport] WebGL renderer unavailable, falling back:', error);
      emit('rendererFallback', 'standard');
    }
  }

  if (!isActiveTerminalInstance(nextTerminal)) {
    return;
  }

  nextTerminal.onData((data) => {
    void writeToActiveSession(data, 'write terminal input');
  });

  nextTerminal.onResize(({ cols, rows }) => {
    void sendResize(cols, rows);
  });
  nextTerminal.attachCustomKeyEventHandler(handleShortcutKey);
}

function createPathLinkProvider(nextTerminal: Terminal): ILinkProvider {
  return {
    provideLinks(bufferLineNumber, callback) {
      const line =
        nextTerminal.buffer.active
          .getLine(terminalBufferLineIndex(bufferLineNumber))
          ?.translateToString(true) ?? '';
      const links: ILink[] = findTerminalPathLinks(line).map((link) => ({
        text: link.path,
        range: terminalLinkRange(bufferLineNumber, link.startIndex, link.endIndex),
        decorations: {
          pointerCursor: true,
          underline: true,
        },
        activate: (event) => {
          if (!event.ctrlKey && !event.metaKey) return;
          event.preventDefault();
          const resolvedPath = resolveTerminalPath(link.path, props.workingDirectory);
          if (resolvedPath) openTerminalPathMenu(event, resolvedPath);
        },
      }));
      callback(links);
    },
  };
}

async function openTerminalPath(path: string) {
  try {
    const result = await window.shellApi.openPath(path);
    if (result) notifyError(new Error(result), '打开文件失败');
  } catch (error) {
    notifyError(error, '打开文件失败');
  }
}

async function revealTerminalPath(path: string) {
  try {
    await window.shellApi.showItemInFolder(path);
  } catch (error) {
    notifyError(error, '在文件资源管理器中显示失败');
  }
}

function openTerminalPathMenu(event: MouseEvent, path: string) {
  const openAction = () => {
    void openTerminalPath(path);
  };
  const items: ContextMenuItem[] = [
    {
      id: 'terminal-path-open',
      label: '打开文件',
      action: openAction,
    },
    {
      id: 'terminal-path-reveal',
      label: '在文件资源管理器中显示',
      action: () => {
        void revealTerminalPath(path);
      },
    },
  ];
  openContextMenu(event.clientX, event.clientY, items);
}

function getTerminalRowHeight() {
  const rowElement = hostRef.value?.querySelector('.xterm-rows > div');
  const rowHeight = rowElement?.getBoundingClientRect().height ?? 0;
  if (rowHeight > 0) {
    return rowHeight;
  }
  if (!terminal || !hostRef.value || terminal.rows <= 0) {
    return 0;
  }
  return hostRef.value.clientHeight / terminal.rows;
}

function getHoveredBufferLine() {
  if (!terminal || hoveredViewportRow.value === null) {
    return null;
  }
  return terminal.buffer.active.viewportY + hoveredViewportRow.value;
}

function readBufferLine(bufferLine: number) {
  if (!terminal) {
    return '';
  }
  return terminal.buffer.active.getLine(bufferLine)?.translateToString(true).trim() ?? '';
}

function buildCommandSuggestion(lineText: string, bufferLine: number) {
  if (!terminal || bufferLine !== terminal.buffer.active.baseY + terminal.buffer.active.cursorY) {
    return '';
  }

  const inputMatch = lineText.match(/(?:^|[>$#]\s+)([A-Za-z][\w.-]*)$/);
  const prefix = inputMatch?.[1]?.toLowerCase() ?? '';
  if (prefix.length < 1) {
    return '';
  }

  const suggestion = COMMON_COMMANDS.find(
    (command) => command.startsWith(prefix) && command !== prefix
  );
  return suggestion ?? '';
}

function handleMouseMove(event: MouseEvent) {
  if (!terminal || !hostRef.value) {
    hoveredViewportRow.value = null;
    hoveredLineText.value = '';
    hoveredSuggestion.value = '';
    return;
  }

  const rowHeight = getTerminalRowHeight();
  if (rowHeight <= 0) {
    return;
  }

  const rect = hostRef.value.getBoundingClientRect();
  const nextRow = Math.max(
    0,
    Math.min(terminal.rows - 1, Math.floor((event.clientY - rect.top) / rowHeight))
  );
  hoveredViewportRow.value = nextRow;
  const bufferLine = getHoveredBufferLine();
  const lineText = bufferLine === null ? '' : readBufferLine(bufferLine);
  hoveredLineText.value = lineText;
  hoveredSuggestion.value = bufferLine === null ? '' : buildCommandSuggestion(lineText, bufferLine);
}

function clearHoveredLine() {
  hoveredViewportRow.value = null;
  hoveredLineText.value = '';
  hoveredSuggestion.value = '';
}

function selectHoveredLine() {
  const bufferLine = getHoveredBufferLine();
  if (!terminal || bufferLine === null) {
    return;
  }
  terminal.selectLines(bufferLine, bufferLine);
  terminal.focus();
}

function acceptSuggestion() {
  if (!hoveredSuggestion.value || !hoveredLineText.value) {
    return;
  }

  const inputMatch = hoveredLineText.value.match(/([A-Za-z][\w.-]*)$/);
  const prefix = inputMatch?.[1] ?? '';
  if (!prefix || !hoveredSuggestion.value.startsWith(prefix)) {
    return;
  }

  void writeInput(hoveredSuggestion.value.slice(prefix.length));
}

async function sendResize(cols?: number, rows?: number) {
  if (!terminal || !hostRef.value) return;
  const pixelWidth = Math.round(hostRef.value.clientWidth);
  const pixelHeight = Math.round(hostRef.value.clientHeight);
  if (pixelWidth <= 0 || pixelHeight <= 0) return;
  const nextCols = cols ?? terminal.cols;
  const nextRows = rows ?? terminal.rows;
  try {
    if (props.resizeHandler) {
      await props.resizeHandler(nextCols, nextRows);
    } else {
      await window.terminalApi.resizeSession({
        sessionId: props.sessionId,
        cols: nextCols,
        rows: nextRows,
        pixelWidth,
        pixelHeight,
      });
    }
  } catch (error) {
    console.warn('[TerminalViewport] Failed to resize session:', error);
  }
}

async function writeToActiveSession(data: string, context: string) {
  if (!data) return;

  try {
    if (props.writeHandler) {
      await props.writeHandler(data);
    } else {
      await window.terminalApi.write(props.sessionId, data);
    }
  } catch (error) {
    console.warn(`[TerminalViewport] Failed to ${context}:`, error);
  }
}

async function writeInput(data: string) {
  if (!data) {
    return;
  }

  await writeToActiveSession(data, 'write terminal input');
}

async function copySelection() {
  const selection = terminal?.getSelection() ?? '';
  if (!selection) {
    terminal?.focus();
    return;
  }

  await window.terminalApi.writeClipboardText(selection);
  terminal?.focus();
}

async function pasteClipboard() {
  const text = await window.terminalApi.readClipboardText();
  if (!text) {
    terminal?.focus();
    return;
  }

  await writeInput(text);
  terminal?.focus();
}

function handleShortcutKey(event: KeyboardEvent): boolean {
  if (event.type !== 'keydown') {
    return true;
  }

  if (eventMatchesAccelerator(event, props.copyShortcut)) {
    event.preventDefault();
    void copySelection();
    return false;
  }

  if (eventMatchesAccelerator(event, props.pasteShortcut)) {
    event.preventDefault();
    void pasteClipboard();
    return false;
  }

  return true;
}

function scheduleTerminalWriteDrain() {
  if (renderDrainScheduled) return;
  renderDrainScheduled = true;
  window.requestAnimationFrame(() => {
    renderDrainScheduled = false;
    drainTerminalWriteQueue();
  });
}

function drainTerminalWriteQueue() {
  if (!terminal || renderWriteInFlight || !renderQueue.hasPending()) return;

  const targetTerminal = terminal;
  const batch = renderQueue.take();
  renderWriteInFlight = true;
  if (batch.reset) targetTerminal.reset();

  const previousSuppression = suppressTerminalResponses;
  suppressTerminalResponses = batch.suppressResponses;
  const restoreInput = setTerminalReplayInputSuppressed(targetTerminal, batch.suppressResponses);

  const finish = () => {
    restoreInput();
    suppressTerminalResponses = previousSuppression;
    renderWriteInFlight = false;
    updateOutputBackpressure(renderQueue.completeWrite());
    if (renderQueue.hasPending()) scheduleTerminalWriteDrain();
  };

  try {
    targetTerminal.write(batch.data, finish);
  } catch (error) {
    console.warn('[TerminalViewport] Failed to render terminal buffer:', error);
    finish();
  }
}

function enqueueTerminalWrite(data: string, suppressResponses = false, reset = false) {
  if (!terminal || (!data && !reset)) return;
  updateOutputBackpressure(renderQueue.enqueue(data, suppressResponses, reset));
  scheduleTerminalWriteDrain();
}

function updateOutputBackpressure(paused: boolean) {
  if (outputPaused === paused) return;
  outputPaused = paused;
  void props.outputPausedHandler?.(paused);
}

function writeOutput(data: string) {
  if (!props.streamingOutput || !data) return;
  enqueueTerminalWrite(data);
}

function clearOutput() {
  if (!terminal) return;
  renderQueue.enqueue('', false, true);
  updateOutputBackpressure(renderQueue.isPaused);
  lastRenderedBuffer = '';
  hasRenderedBuffer = true;
  scheduleTerminalWriteDrain();
}

function renderBuffer(nextBuffer: string) {
  if (!terminal) return;

  const liveStart = !hasRenderedBuffer && props.claimSessionStart?.(props.sessionId);
  const replayingBuffer =
    !liveStart && shouldSuppressTerminalResponses(lastRenderedBuffer, nextBuffer, hasRenderedBuffer);
  if (!hasRenderedBuffer) {
    if (nextBuffer) {
      enqueueTerminalWrite(nextBuffer, replayingBuffer);
    }
    lastRenderedBuffer = nextBuffer;
    hasRenderedBuffer = true;
    return;
  }

  const delta = terminalOutputDelta(lastRenderedBuffer, nextBuffer);
  if (delta.data) {
    enqueueTerminalWrite(delta.data, replayingBuffer, delta.reset);
  }
  lastRenderedBuffer = nextBuffer;
  hasRenderedBuffer = true;
}

async function handleContextMenu(event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
  if (!terminal) return;

  const source = terminal;
  const selection = terminal.getSelection();
  const hasSelection = selection.length > 0;

  openContextMenu(event.clientX, event.clientY, [
    {
      id: 'terminal-copy',
      label: '复制',
      disabled: !hasSelection,
      action: () => {
        void copySelection();
      },
    },
    {
      id: 'terminal-paste',
      label: '粘贴',
      action: () => {
        void pasteClipboard();
      },
    },
  ], selection.trim() && selection.length <= 16384 ? {
    metadata: { selection: { count: 1, hasText: true } },
    text: selection,
    isCurrent: () => terminal === source && source.getSelection() === selection,
  } : undefined);
}

function fitTerminal() {
  if (!fitAddon || !hostRef.value) return;
  if (hostRef.value.clientWidth <= 0 || hostRef.value.clientHeight <= 0) return;
  fitAddon.fit();
}

function refit() {
  const cols = terminal?.cols;
  const rows = terminal?.rows;
  fitTerminal();
  // onResize already reports changed row/column counts synchronously.
  if (cols === terminal?.cols && rows === terminal?.rows) void sendResize();
}

function restoreViewport() {
  if (!terminal || !hostRef.value) return;
  restoreTerminalViewport(
    { width: hostRef.value.clientWidth, height: hostRef.value.clientHeight },
    fitTerminal,
    () => terminal?.scrollToBottom(),
    () => void sendResize()
  );
}

function focus() {
  terminal?.focus();
}

function clear() {
  terminal?.clear();
  terminal?.reset();
  lastRenderedBuffer = '';
}

function clearSearchResults() {
  searchAddon?.clearDecorations();
  emit('searchResults', { resultIndex: -1, resultCount: 0 });
}

function findNext(query: string, incremental = false) {
  const term = query.trim();
  if (!term || !searchAddon) {
    clearSearchResults();
    return false;
  }

  return searchAddon.findNext(term, {
    decorations: SEARCH_DECORATIONS,
    incremental,
  });
}

function findPrevious(query: string) {
  const term = query.trim();
  if (!term || !searchAddon) {
    clearSearchResults();
    return false;
  }

  return searchAddon.findPrevious(term, {
    decorations: SEARCH_DECORATIONS,
  });
}

defineExpose({
  clearSearchResults,
  clear,
  focus,
  refit,
  restoreViewport,
  findNext,
  findPrevious,
  writeOutput,
  clearOutput,
});

watch(
  () => props.buffer,
  (value) => {
    if (props.streamingOutput) return;
    renderBuffer(value);
  },
  { flush: 'post' }
);

// Live-update xterm theme + viewport background when scheme changes
watch(
  () => [props.fontFamily, props.fontSize, props.fontWeight],
  () => {
    if (!terminal) return;
    terminal.options.fontFamily = props.fontFamily;
    terminal.options.fontSize = props.fontSize;
    terminal.options.fontWeight = props.fontWeight;
    fitTerminal();
  }
);

watch(
  () => [props.colorSchemeId, props.bgStyle?.textColor],
  () => {
    if (!terminal) return;
    terminal.options.theme = resolveTerminalTheme();
    terminal.refresh(0, terminal.rows - 1);
  }
);

function syncBellStyle() {
  // xterm 6 no longer exposes the legacy bell option on the viewport.
  if (terminal && 'bellStyle' in terminal.options) {
    terminal.options.bellStyle = props.enableBell ? 'sound' : 'none';
  }
}

watch(() => props.enableBell, syncBellStyle);

onMounted(async () => {
  await createTerminal();
  const mountedTerminal = terminal;
  if (!mountedTerminal || !hostRef.value) return;
  mountedTerminal.open(hostRef.value);
  if (props.autoFocus) {
    mountedTerminal.focus();
  }
  await nextTick();
  fitTerminal();
  if (!props.streamingOutput) {
    renderBuffer(props.buffer);
  }
  emit('ready');
  await sendResize();

  if (mountedTerminal !== terminal || !hostRef.value) return;
  resizeObserver = new ResizeObserver(() => {
    window.clearTimeout(resizeTimer);
    if (props.resizeDelay) resizeTimer = window.setTimeout(refit, props.resizeDelay);
    else refit();
  });
  resizeObserver.observe(hostRef.value);
});

onBeforeUnmount(() => {
  window.clearTimeout(resizeTimer);
  resizeObserver?.disconnect();
  resizeObserver = null;
  searchResultsDisposable?.dispose();
  searchResultsDisposable = null;
  pathLinksDisposable?.dispose();
  pathLinksDisposable = null;
  renderQueue.clear();
  updateOutputBackpressure(false);
  renderDrainScheduled = false;
  renderWriteInFlight = false;
  suppressTerminalResponses = false;
  hasRenderedBuffer = false;
  terminal?.dispose();
  terminal = null;
});
</script>

<template>
  <div
    class="terminal-viewport"
    :class="{
      'terminal-viewport--no-grid': !activeScheme.showGrid || hasCustomBg,
      'terminal-viewport--custom-bg': hasCustomBg,
    }"
    :style="viewportInlineStyle"
    @mousemove="handleMouseMove"
    @mouseleave="clearHoveredLine"
    @contextmenu="handleContextMenu"
  >
    <div
      v-if="hasCustomBg && !showVideo"
      v-memo="[backgroundMemoKey]"
      class="terminal-viewport__bg-layer"
      :style="backgroundLayerStyle"
    />

    <!-- Video background layer (only for video type) -->
    <video
      v-if="showVideo"
      v-memo="[backgroundMemoKey]"
      class="terminal-viewport__bg-video"
      :src="bgVideo"
      autoplay
      loop
      muted
      playsinline
      :style="backgroundVideoStyle"
    />

    <!-- xterm host -->
    <div class="terminal-viewport__host-frame">
      <div ref="hostRef" class="terminal-viewport__host" />
    </div>

    <div
      v-if="hoveredViewportRow !== null"
      class="terminal-viewport__row-highlight"
      :style="{
        top: `${3 + hoveredViewportRow * getTerminalRowHeight()}px`,
        height: `${getTerminalRowHeight()}px`,
      }"
      aria-hidden="true"
    />

    <UiButton
      v-if="hoveredViewportRow !== null && hoveredLineText"
      class="terminal-viewport__line-action"
      size="sm"
      variant="ghost"
      type="button"
      title="选择此行"
      @click.stop="selectHoveredLine"
    >
      行
    </UiButton>

    <UiButton
      v-if="hoveredSuggestion"
      class="terminal-viewport__suggestion"
      size="sm"
      variant="ghost"
      type="button"
      :title="`补齐 ${hoveredSuggestion}`"
      @click.stop="acceptSuggestion"
    >
      Tab {{ hoveredSuggestion }}
    </UiButton>
  </div>
</template>

<style lang="scss" scoped>
.terminal-viewport {
  position: relative;
  width: 100%;
  max-width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  background-color: var(--term-bg-color, var(--ui-surface-panel, #0f1524));
  background-image:
    linear-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
  background-size: 32px 32px;
  border: 1px solid rgba(148, 163, 184, 0.14);
  overflow: hidden;
  transition: background-color 0.3s ease;
  isolation: isolate;

  &--no-grid {
    background-image: none;
  }

  // xterm ships with black defaults in xterm.css; override them at the viewport
  // boundary so both scheme backgrounds and custom backgrounds can show through.
  :deep(.xterm) {
    background-color: transparent !important;
  }

  :deep(.xterm-viewport) {
    background-color: transparent !important;
  }

  :deep(.xterm-screen) {
    background-color: transparent !important;
  }

  :deep(.xterm-screen canvas) {
    background-color: transparent !important;
  }

  :deep(.xterm-helpers) {
    background-color: transparent !important;
  }

  :deep(.composition-view) {
    background: transparent !important;
    background-color: transparent !important;
  }
}

.terminal-viewport__bg-layer,
/* Video background (sits behind terminal) */
.terminal-viewport__bg-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
  contain: paint;
}

.terminal-viewport__host-frame {
  position: absolute;
  inset: 0;
  z-index: 1;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  padding: 3px;
}

/* Terminal host container */
.terminal-viewport__host {
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;

  :deep(.xterm) {
    width: 100%;
    max-width: 100%;
    height: 100%;
  }

  :deep(.xterm-screen) {
    max-width: 100%;
  }

  :deep(.xterm-screen canvas) {
    max-width: 100%;
  }

  :deep(.xterm-viewport) {
    overflow-y: auto;
    overflow-x: hidden;
  }
}

.terminal-viewport__row-highlight {
  position: absolute;
  left: 3px;
  right: 3px;
  z-index: 2;
  border-top: 1px solid rgba(102, 204, 255, 0.12);
  border-bottom: 1px solid rgba(102, 204, 255, 0.1);
  background: rgba(102, 204, 255, 0.08);
  pointer-events: none;
}

.terminal-viewport .terminal-viewport__line-action,
.terminal-viewport .terminal-viewport__suggestion {
  position: absolute;
  z-index: 3;
  min-width: 0;
  height: 24px;
  min-height: 24px;
  padding-top: 0;
  padding-bottom: 0;
  border: 1px solid rgba(102, 204, 255, 0.28);
  border-radius: 6px;
  background: rgba(15, 23, 42, 0.78);
  color: #d8f3ff;
  font-family: Consolas, 'Cascadia Mono', monospace;
  font-size: 11px;
  font-weight: 500;
  line-height: 22px;
  backdrop-filter: var(--ui-acrylic-filter);
  -webkit-backdrop-filter: var(--ui-acrylic-filter);
  box-shadow: none;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
  transform: none;

  &:hover:not(:disabled) {
    transform: none;
  }

  ::part(label) {
    line-height: 22px;
  }
}

.terminal-viewport__line-action {
  top: 11px;
  right: 11px;
  padding: 0 8px;
}

.terminal-viewport__suggestion {
  right: 51px;
  bottom: 11px;
  padding: 0 10px;

  &:hover {
    border-color: rgba(102, 204, 255, 0.52);
    background: rgba(14, 116, 144, 0.72);
  }
}
</style>
