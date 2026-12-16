import { useEditorState } from '@tiptap/react';
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { atom } from '@tldraw/state';
import {
  DefaultStylePanel,
  createShapeId,
  defaultShapeUtils,
  Tldraw,
  createTLStore,
  useEditor,
  useValue,
  type TLShapePartial,
  type TLAnyShapeUtilConstructor,
  type Editor,
  type TLStoreSnapshot,
} from 'tldraw';
import 'tldraw/tldraw.css';
import {
  knowledgeNativeTextShapeUtils,
  mergeKnowledgeShapeUtils,
} from './knowledge_native_text_shapes';
import { CANVAS_FONT_SIZE_MAX, CANVAS_FONT_SIZE_MIN, parseCanvasFontSize, readCanvasFontSize, supportsCanvasFontSize } from './knowledge_font_size';
import { knowledgeShapeUtils } from './knowledge_content_shapes';
import { alignBounds, distributeBounds, type CanvasBounds } from './knowledge_canvas_geometry';
import { knowledgeTldrawAssetUrls } from './knowledge_tldraw_assets';
import { enableKnowledgeCanvasSnapping } from './knowledge_canvas_snap';
import {
  consumeKnowledgeCanvasClickSuppression,
  type KnowledgeCanvasClickSuppression,
  markKnowledgeCanvasDragCreated,
  resetKnowledgeCanvasClickSuppression,
} from './knowledge_canvas_drag';
import {
  getKnowledgeCanvasLayoutActionDisabled,
  KNOWLEDGE_CANVAS_LAYOUT_ACTIONS,
  type KnowledgeCanvasTool,
} from './knowledge_canvas_tools';
import {
  KnowledgeRichTextProvider,
  useKnowledgeRichTextContext,
} from './knowledge_rich_text_context';
import { KnowledgeCanvasDockToggle } from './knowledge_canvas_dock_toggle';
import {
  KnowledgeLayoutActionIconSvg,
  KnowledgeToolThumbnailSvg,
} from './knowledge_diagram_graphics';
import { KnowledgeCanvasScrollbar } from './knowledge_canvas_scrollbar';
import { defineCustomElements } from '@guyantools/ui-core';
import {
  loadKnowledgeCanvasToolOrder,
  moveKnowledgeCanvasToolGroup,
  saveKnowledgeCanvasToolOrder,
} from './knowledge_canvas_tool_order';

const CANVAS_SHAPES = [...knowledgeShapeUtils, ...knowledgeNativeTextShapeUtils];
const CANVAS_STORE_SHAPES = mergeKnowledgeShapeUtils(
  defaultShapeUtils as any,
  CANVAS_SHAPES as any
) as TLAnyShapeUtilConstructor[];

const CANVAS_COMPONENTS: { StylePanel: null } = { StylePanel: null };

const KNOWLEDGE_STYLE_COLORS = [
  ['black', '#1f2937'],
  ['grey', '#64748b'],
  ['light-violet', '#a78bfa'],
  ['violet', '#7c3aed'],
  ['blue', '#2563eb'],
  ['light-blue', '#60a5fa'],
  ['green', '#16a34a'],
  ['light-green', '#4ade80'],
  ['yellow', '#eab308'],
  ['orange', '#f97316'],
  ['light-red', '#f87171'],
  ['red', '#dc2626'],
  ['white', '#ffffff'],
] as const;

type KnowledgeCustomStyleKey = 'color' | 'backgroundColor' | 'labelColor';

function KnowledgeColorPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const hostRef = useRef<HTMLElement | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const swatches = useMemo(() => KNOWLEDGE_STYLE_COLORS.map(([, value]) => value), []);

  useEffect(() => {
    defineCustomElements();
    const host = hostRef.current as
      | (HTMLElement & {
          value?: string;
          swatches?: string[];
          size?: 'sm' | 'md';
          showInput?: boolean;
        })
      | null;
    if (!host) return;
    host.swatches = swatches;
    host.size = 'sm';
    host.showInput = true;
    const handleChange = (event: Event) => {
      const value = (event as CustomEvent<{ value?: string }>).detail?.value;
      if (typeof value === 'string') onChangeRef.current(value);
    };
    host.addEventListener('gt-change', handleChange);
    return () => host.removeEventListener('gt-change', handleChange);
  }, [swatches]);

  useEffect(() => {
    const host = hostRef.current as (HTMLElement & { value?: string }) | null;
    if (host) host.value = value;
  }, [value]);

  return createElement('gt-color-picker', {
    ref: hostRef,
    className: 'knowledge-tldraw-color-picker',
    'aria-label': label,
  });
}

function getSelectedKnowledgeStyleValue(editor: Editor | null, key: KnowledgeCustomStyleKey) {
  const shape = editor
    ?.getSelectedShapes()
    .find((item) => item.type === 'knowledge-flowchart' || item.type === 'knowledge-diagram');
  if (!shape) return key === 'labelColor' ? 'black' : 'blue';
  const value = String(
    (shape.props as Record<string, unknown>)[key] ?? (key === 'labelColor' ? 'black' : 'blue')
  );
  return KNOWLEDGE_STYLE_COLORS.find(([name]) => name === value)?.[1] ?? value;
}

export interface KnowledgeTldrawAppProps {
  snapshot: TLStoreSnapshot;
  readonly: boolean;
  onDocumentChange: (snapshot: TLStoreSnapshot) => void;
  zoom?: number;
  onZoomChange?: (zoom: number) => void;
  licenseKey?: string;
}

type ToolDragState = {
  pointerId: number;
  tool: KnowledgeCanvasTool;
  startX: number;
  startY: number;
  shapeId: string | null;
};

function KnowledgeToolPreview({ kind }: { kind: string }) {
  return (
    <span className={`knowledge-tldraw-tool__preview knowledge-tldraw-tool__preview--${kind}`}>
      <KnowledgeToolThumbnailSvg kind={kind} />
    </span>
  );
}

function KnowledgeFontSizeField() {
  const editor = useEditor();
  const selection = useValue('canvas text selection', () => editor.getSelectedShapes().filter(
    (shape) => supportsCanvasFontSize(shape.type) && !editor.isShapeOrAncestorLocked(shape)
  ), [editor]);
  const themeFontSize = useValue('theme font size', () => editor.getCurrentTheme().fontSize, [editor]);
  const first = selection[0];
  const size = first ? readCanvasFontSize(first, themeFontSize) : 0;
  const value = first && selection.every((shape) => readCanvasFontSize(shape, themeFontSize) === size)
    ? String(size) : '';
  const selectionKey = selection.map((shape) => shape.id).join(',');
  const styledFrameIds = useRef(new Set<string>());
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value, selectionKey]);
  useEffect(() => {
    const container = editor.getContainer();
    for (const id of styledFrameIds.current) {
      container
        .querySelector<HTMLElement>(`[data-shape-id="${id}"]`)
        ?.style.removeProperty('--knowledge-content-font-size');
    }
    const nextFrameIds = new Set<string>();
    for (const shape of editor.getSelectedShapes()) {
      if (shape.type !== 'frame') continue;
      const element = container.querySelector<HTMLElement>(`[data-shape-id="${shape.id}"]`);
      if (!element) continue;
      element.style.setProperty('--knowledge-content-font-size', `${size}px`);
      nextFrameIds.add(shape.id);
    }
    styledFrameIds.current = nextFrameIds;
  }, [editor, selectionKey, size]);
  if (!first) return null;

  function commit() {
    const next = parseCanvasFontSize(draft);
    if (next === undefined) {
      setDraft(value);
      return;
    }
    if (draft === value) return;
    editor.markHistoryStoppingPoint('change canvas font size');
    editor.updateShapes(
      selection.map(
        (shape) =>
          ({
            id: shape.id,
            type: shape.type,
            ...(shape.type === 'frame'
              ? { meta: { fontSize: next } }
              : { props: { fontSize: next } }),
          }) as TLShapePartial
      )
    );
    setDraft(String(next));
  }

  return (
    <label className="knowledge-tldraw-font-size">
      <span>字号</span>
      <input
        aria-label="字号（px）"
        type="number"
        min={CANVAS_FONT_SIZE_MIN}
        max={CANVAS_FONT_SIZE_MAX}
        step={1}
        placeholder="混合"
        value={draft}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <span>px</span>
    </label>
  );
}

function KnowledgeStylePanel({
  editor,
  collapsed,
  selectedShapeCount,
  onToggle,
  align,
  distribute,
  selectedKnowledgeShapeCount,
  setCustomStyle,
}: {
  editor: Editor | null;
  collapsed: boolean;
  selectedShapeCount: number;
  onToggle: () => void;
  align: (command: Parameters<typeof alignBounds>[1]) => void;
  distribute: (axis: 'horizontal' | 'vertical') => void;
  selectedKnowledgeShapeCount: number;
  setCustomStyle: (key: KnowledgeCustomStyleKey, value: string) => void;
}) {
  const { controller } = useKnowledgeRichTextContext();
  const selectedRichTextShape = controller?.shapeId ?? null;
  useEditorState({
    editor: controller?.editor ?? null,
    selector: ({ transactionNumber }) => transactionNumber,
  });
  const selectedLink = String(controller?.editor.getAttributes('link').href ?? '');
  const [linkHref, setLinkHref] = useState('');

  useEffect(() => setLinkHref(selectedLink), [selectedLink, selectedRichTextShape]);

  const runRichTextCommand = (command: () => boolean) => {
    if (!controller || controller.editor.isDestroyed) return;
    controller.beginEditing();
    command();
  };

  return (
    <aside
      aria-label="布局与样式"
      onKeyDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className={`knowledge-tldraw-style-dock${collapsed ? ' knowledge-tldraw-style-dock--collapsed' : ''}`}
    >
      <KnowledgeCanvasDockToggle
        side="right"
        collapsed={collapsed}
        label={collapsed ? '展开布局与样式' : '收起布局与样式'}
        onToggle={onToggle}
      />
      <div
        className={`knowledge-tldraw-style-dock__content${collapsed ? ' knowledge-tldraw-style-dock__content--collapsed' : ''}`}
        inert={collapsed}
      >
        <>
          <div className="knowledge-tldraw-style-dock__native">
            <KnowledgeCanvasScrollbar>
              <DefaultStylePanel />
            </KnowledgeCanvasScrollbar>
          </div>
          <KnowledgeFontSizeField />
          <div
            className={`knowledge-tldraw-rich-text-dock${selectedRichTextShape ? '' : ' knowledge-tldraw-rich-text-dock--inactive'}`}
            aria-hidden={!selectedRichTextShape}
          >
            {selectedRichTextShape && controller && (
              <>
                <div className="knowledge-tldraw-sidebar__title">富文本编辑</div>
                <KnowledgeCanvasScrollbar className="knowledge-tldraw-scrollbar--section">
                  <div className="knowledge-tldraw-rich-text-dock__controls">
                    <button
                      type="button"
                      className={controller.editor.isActive('bold') ? 'is-active' : ''}
                      title="粗体"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleBold().run()
                        )
                      }
                    >
                      B
                    </button>
                    <button
                      type="button"
                      className={controller.editor.isActive('italic') ? 'is-active' : ''}
                      title="斜体"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleItalic().run()
                        )
                      }
                    >
                      I
                    </button>
                    <button
                      type="button"
                      className={controller.editor.isActive('underline') ? 'is-active' : ''}
                      title="下划线"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleUnderline().run()
                        )
                      }
                    >
                      U
                    </button>
                    <button
                      type="button"
                      className={controller.editor.isActive('strike') ? 'is-active' : ''}
                      title="删除线"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleStrike().run()
                        )
                      }
                    >
                      S
                    </button>
                    <button
                      type="button"
                      className={controller.editor.isActive('paragraph') ? 'is-active' : ''}
                      title="正文"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().setParagraph().run()
                        )
                      }
                    >
                      P
                    </button>
                    {([1, 2, 3] as const).map((level) => (
                      <button
                        key={level}
                        type="button"
                        className={
                          controller.editor.isActive('heading', { level }) ? 'is-active' : ''
                        }
                        title={`标题 ${level}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() =>
                          runRichTextCommand(() =>
                            controller.editor.chain().focus().toggleHeading({ level }).run()
                          )
                        }
                      >
                        H{level}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={controller.editor.isActive('blockquote') ? 'is-active' : ''}
                      title="引用"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleBlockquote().run()
                        )
                      }
                    >
                      引用
                    </button>
                    <button
                      type="button"
                      className={controller.editor.isActive('codeBlock') ? 'is-active' : ''}
                      title="代码块"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleCodeBlock().run()
                        )
                      }
                    >
                      {'</>'}
                    </button>
                    <button
                      type="button"
                      title="行内代码"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleCode().run()
                        )
                      }
                    >
                      行内代码
                    </button>
                    <button
                      type="button"
                      title="分隔线"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().setHorizontalRule().run()
                        )
                      }
                    >
                      分隔线
                    </button>
                    <button
                      type="button"
                      title="无序列表"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleBulletList().run()
                        )
                      }
                    >
                      • 列表
                    </button>
                    <button
                      type="button"
                      title="有序列表"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleOrderedList().run()
                        )
                      }
                    >
                      1. 列表
                    </button>
                    <button
                      type="button"
                      title="任务列表"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().toggleTaskList().run()
                        )
                      }
                    >
                      任务
                    </button>
                    {(['left', 'center', 'right'] as const).map((alignment) => (
                      <button
                        key={alignment}
                        type="button"
                        className={
                          controller.editor.isActive({ textAlign: alignment }) ? 'is-active' : ''
                        }
                        title={`${alignment} 对齐`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() =>
                          runRichTextCommand(() =>
                            controller.editor.chain().focus().setTextAlign(alignment).run()
                          )
                        }
                      >
                        {alignment === 'left' ? '左' : alignment === 'center' ? '中' : '右'}
                      </button>
                    ))}
                    <input
                      aria-label="链接地址"
                      type="url"
                      value={linkHref}
                      placeholder="https://"
                      onChange={(event) => setLinkHref(event.currentTarget.value)}
                    />
                    <button
                      type="button"
                      title="应用链接"
                      disabled={!linkHref.trim()}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor
                            .chain()
                            .focus()
                            .extendMarkRange('link')
                            .setLink({ href: linkHref.trim() })
                            .run()
                        )
                      }
                    >
                      链接
                    </button>
                    <button
                      type="button"
                      title="移除链接"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor
                            .chain()
                            .focus()
                            .extendMarkRange('link')
                            .unsetLink()
                            .run()
                        )
                      }
                    >
                      移除
                    </button>
                    <button
                      type="button"
                      title="撤销"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() => controller.editor.chain().focus().undo().run())
                      }
                    >
                      ↶
                    </button>
                    <button
                      type="button"
                      title="重做"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() => controller.editor.chain().focus().redo().run())
                      }
                    >
                      ↷
                    </button>
                    <button
                      type="button"
                      title="清除格式"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        runRichTextCommand(() =>
                          controller.editor.chain().focus().clearNodes().unsetAllMarks().run()
                        )
                      }
                    >
                      清除
                    </button>
                  </div>
                </KnowledgeCanvasScrollbar>
              </>
            )}
          </div>
          <div className="knowledge-tldraw-layout-dock">
            <div className="knowledge-tldraw-sidebar__title">布局</div>
            <div className="knowledge-tldraw-sidebar__hint">
              {selectedShapeCount > 0 ? `已选 ${selectedShapeCount} 个` : '选择元素后可用'}
            </div>
            <KnowledgeCanvasScrollbar className="knowledge-tldraw-scrollbar--section">
              <div className="knowledge-tldraw-layout-actions">
                {KNOWLEDGE_CANVAS_LAYOUT_ACTIONS.map((action) => {
                  const disabled = getKnowledgeCanvasLayoutActionDisabled(
                    action.id,
                    selectedShapeCount
                  );
                  return (
                    <button
                      className="knowledge-tldraw-layout-action"
                      key={action.id}
                      type="button"
                      title={action.description}
                      disabled={disabled}
                      onClick={() =>
                        action.kind === 'align'
                          ? align(action.value as Parameters<typeof alignBounds>[1])
                          : distribute(action.value as 'horizontal' | 'vertical')
                      }
                    >
                      <span className="knowledge-tldraw-layout-action__glyph" aria-hidden="true">
                        <KnowledgeLayoutActionIconSvg actionId={action.id} />
                      </span>
                      <span>{action.label}</span>
                    </button>
                  );
                })}
              </div>
            </KnowledgeCanvasScrollbar>
          </div>
          {selectedKnowledgeShapeCount > 0 && (
            <div className="knowledge-tldraw-custom-style-dock">
              <div className="knowledge-tldraw-sidebar__title">自定义图形</div>
              <KnowledgeCanvasScrollbar className="knowledge-tldraw-custom-style-scrollbar">
                <div className="knowledge-tldraw-custom-style-list">
                  {(
                    [
                      ['color', '边框颜色'],
                      ['backgroundColor', '背景颜色'],
                      ['labelColor', '字体颜色'],
                    ] as const
                  ).map(([key, label]) => (
                    <div className="knowledge-tldraw-custom-style-row" key={key}>
                      <span className="knowledge-tldraw-custom-style-row__label">{label}</span>
                      <div className="knowledge-tldraw-custom-style-row__picker">
                        <KnowledgeColorPicker
                          label={label}
                          value={getSelectedKnowledgeStyleValue(editor, key)}
                          onChange={(value) => setCustomStyle(key, value)}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </KnowledgeCanvasScrollbar>
            </div>
          )}
        </>
      </div>
    </aside>
  );
}

function KnowledgeTldrawAppContent({
  snapshot,
  readonly,
  onDocumentChange,
  zoom = 1,
  onZoomChange,
  licenseKey,
}: KnowledgeTldrawAppProps) {
  const { setSelectedShapeId } = useKnowledgeRichTextContext();
  const editorRef = useRef<Editor | null>(null);
  const [selectedShapeCount, setSelectedShapeCount] = useState(0);
  const [selectedKnowledgeShapeCount, setSelectedKnowledgeShapeCount] = useState(0);
  const [leftDockCollapsed, setLeftDockCollapsed] = useState(false);
  const [rightDockCollapsed, setRightDockCollapsed] = useState(false);
  const [toolGroups, setToolGroups] = useState(loadKnowledgeCanvasToolOrder);
  const [draggingToolGroupId, setDraggingToolGroupId] = useState<string | null>(null);
  const dragStateRef = useRef<ToolDragState | null>(null);
  const suppressClickRef = useRef<KnowledgeCanvasClickSuppression>({ value: false });
  const [openToolGroups, setOpenToolGroups] = useState<Record<string, boolean>>({
    content: true,
    flowchart: true,
    uml: false,
    network: false,
    basic: false,
  });
  const collaborationMode = useMemo(
    () => atom<'readonly' | 'readwrite'>('knowledge-canvas-mode', 'readwrite'),
    []
  );
  const collaborationStatus = useMemo(
    () => atom<'offline' | 'online'>('knowledge-canvas-status', 'offline'),
    []
  );
  const store = useMemo(
    () =>
      createTLStore({
        snapshot,
        shapeUtils: CANVAS_STORE_SHAPES,
        collaboration: { mode: collaborationMode, status: collaborationStatus },
      }),
    [collaborationMode, collaborationStatus]
  );
  const emitRef = useRef(onDocumentChange);
  emitRef.current = onDocumentChange;

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || Math.abs(editor.getCamera().z - zoom) < 0.001) return;
    editor.setCamera({ ...editor.getCamera(), z: zoom });
  }, [zoom]);

  const onMount = useCallback(
    (editor: Editor) => {
      editorRef.current = editor;
      editor.setCamera({ ...editor.getCamera(), z: zoom });
      enableKnowledgeCanvasSnapping(editor);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const documentDispose = editor.store.listen(
        () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => emitRef.current(editor.store.getStoreSnapshot()), 250);
        },
        { source: 'user', scope: 'document' }
      );
      const updateSelection = () => {
        const selected = editor.getSelectedShapes();
        setSelectedShapeCount(selected.length);
        setSelectedKnowledgeShapeCount(
          selected.filter(
            (shape) => shape.type === 'knowledge-flowchart' || shape.type === 'knowledge-diagram'
          ).length
        );
        setSelectedShapeId(
          selected.length === 1 && selected[0].type === 'knowledge-rich-text'
            ? selected[0].id
            : null
        );
      };
      const selectionDispose = editor.store.listen(updateSelection, {
        source: 'all',
        scope: 'all',
      });
      let lastZoom = zoom;
      const zoomDispose = editor.store.listen(
        () => {
          const nextZoom = editor.getCamera().z;
          if (Math.abs(nextZoom - lastZoom) < 0.001) return;
          lastZoom = nextZoom;
          onZoomChange?.(nextZoom);
        },
        { source: 'all', scope: 'all' }
      );
      updateSelection();
      return () => {
        documentDispose();
        selectionDispose();
        zoomDispose();
        if (timer) clearTimeout(timer);
        setSelectedShapeCount(0);
        setSelectedKnowledgeShapeCount(0);
        setSelectedShapeId(null);
        editorRef.current = null;
      };
    },
    [setSelectedShapeId]
  );

  const setCustomStyle = useCallback(
    (key: 'color' | 'backgroundColor' | 'labelColor', value: string) => {
      const editor = editorRef.current;
      if (!editor || readonly) return;
      editor.updateShapes(
        editor
          .getSelectedShapes()
          .filter(
            (shape) => shape.type === 'knowledge-flowchart' || shape.type === 'knowledge-diagram'
          )
          .map((shape) => ({ id: shape.id, type: shape.type, props: { [key]: value } })) as never
      );
    },
    [readonly]
  );

  const addShape = (tool: KnowledgeCanvasTool) => {
    const editor = editorRef.current;
    if (!editor || readonly) return;
    const center = editor.getViewportPageBounds().center;
    const width = typeof tool.props.w === 'number' ? tool.props.w : 180;
    const height = typeof tool.props.h === 'number' ? tool.props.h : 90;
    editor.createShape({
      type: tool.type,
      x: center.x - width / 2,
      y: center.y - height / 2,
      props: tool.props,
    } as never);
  };

  const align = useCallback(
    (command: Parameters<typeof alignBounds>[1]) => {
      const editor = editorRef.current;
      if (!editor || readonly) return;
      const shapes = editor.getSelectedShapes();
      const bounds: CanvasBounds[] = shapes.flatMap((shape) => {
        const box = editor.getShapePageBounds(shape);
        return box
          ? [{ id: shape.id, minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY }]
          : [];
      });
      const deltas = alignBounds(bounds, command);
      editor.updateShapes(
        shapes.flatMap((shape) => {
          const delta = deltas.get(shape.id);
          return delta
            ? [{ id: shape.id, type: shape.type, x: shape.x + delta.dx, y: shape.y + delta.dy }]
            : [];
        }) as never
      );
    },
    [readonly]
  );

  const distribute = useCallback(
    (axis: 'horizontal' | 'vertical') => {
      const editor = editorRef.current;
      if (!editor || readonly) return;
      const shapes = editor.getSelectedShapes();
      const bounds: CanvasBounds[] = shapes.flatMap((shape) => {
        const box = editor.getShapePageBounds(shape);
        return box
          ? [{ id: shape.id, minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY }]
          : [];
      });
      const deltas = distributeBounds(bounds, axis);
      editor.updateShapes(
        shapes.flatMap((shape) => {
          const delta = deltas.get(shape.id);
          return delta
            ? [{ id: shape.id, type: shape.type, x: shape.x + delta.dx, y: shape.y + delta.dy }]
            : [];
        }) as never
      );
    },
    [readonly]
  );

  const screenToPage = (event: React.PointerEvent<HTMLElement>) => {
    const editor = editorRef.current;
    if (!editor) return null;
    return editor.screenToPage({ x: event.clientX, y: event.clientY });
  };

  const handleToolPointerDown = (
    tool: KnowledgeCanvasTool,
    event: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (readonly || event.button !== 0) return;
    resetKnowledgeCanvasClickSuppression(suppressClickRef.current);
    dragStateRef.current = {
      pointerId: event.pointerId,
      tool,
      startX: event.clientX,
      startY: event.clientY,
      shapeId: null,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleToolPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    const editor = editorRef.current;
    if (!drag || !editor || drag.pointerId !== event.pointerId) return;
    const moved = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 5;
    if (!moved && !drag.shapeId) return;
    const point = screenToPage(event);
    if (!point) return;
    if (!drag.shapeId) {
      const width = typeof drag.tool.props.w === 'number' ? drag.tool.props.w : 180;
      const height = typeof drag.tool.props.h === 'number' ? drag.tool.props.h : 90;
      const id = createShapeId();
      editor.markHistoryStoppingPoint('drag create knowledge shape');
      editor.createShape({
        id,
        type: drag.tool.type,
        x: point.x - width / 2,
        y: point.y - height / 2,
        props: drag.tool.props,
      } as never);
      editor.select(id);
      drag.shapeId = id;
      markKnowledgeCanvasDragCreated(suppressClickRef.current);
    } else {
      const shape = editor.getShape(drag.shapeId as never);
      if (!shape) return;
      const width = typeof drag.tool.props.w === 'number' ? drag.tool.props.w : 180;
      const height = typeof drag.tool.props.h === 'number' ? drag.tool.props.h : 90;
      editor.updateShape({
        id: shape.id,
        type: shape.type,
        x: point.x - width / 2,
        y: point.y - height / 2,
      } as never);
    }
  };

  const handleToolPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (dragStateRef.current?.pointerId === event.pointerId) dragStateRef.current = null;
  };

  const handleToolPointerCancel = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (dragStateRef.current?.pointerId === event.pointerId) {
      dragStateRef.current = null;
      resetKnowledgeCanvasClickSuppression(suppressClickRef.current);
    }
  };

  const handleToolGroupDragStart = (groupId: string, event: React.DragEvent<HTMLButtonElement>) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', groupId);
    setDraggingToolGroupId(groupId);
  };

  const handleToolGroupDragEnd = () => {
    setDraggingToolGroupId(null);
  };

  const handleToolGroupDrop = (targetId: string, event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    const sourceId = event.dataTransfer.getData('text/plain') || draggingToolGroupId;
    if (!sourceId || sourceId === targetId) {
      setDraggingToolGroupId(null);
      return;
    }

    const targetBounds = event.currentTarget.getBoundingClientRect();
    const placement =
      event.clientY > targetBounds.top + targetBounds.height / 2 ? 'after' : 'before';
    const nextGroups = moveKnowledgeCanvasToolGroup(toolGroups, sourceId, targetId, placement);
    if (nextGroups !== toolGroups) {
      setToolGroups(nextGroups);
      saveKnowledgeCanvasToolOrder(nextGroups);
    }
    setDraggingToolGroupId(null);
  };

  useEffect(() => {
    collaborationMode.set(readonly ? 'readonly' : 'readwrite');
  }, [collaborationMode, readonly]);

  return (
    <div
      className={`knowledge-tldraw-app${readonly ? '' : leftDockCollapsed ? ' knowledge-tldraw-app--left-collapsed' : ' knowledge-tldraw-app--left-open'}`}
    >
      {!readonly && (
        <aside
          className={`knowledge-tldraw-sidebar knowledge-tldraw-sidebar--left${leftDockCollapsed ? ' knowledge-tldraw-sidebar--collapsed' : ''}`}
          aria-label="新建图形"
          onPointerDown={(event) => {
            editorRef.current?.markEventAsHandled(event.nativeEvent);
            event.stopPropagation();
          }}
        >
          <KnowledgeCanvasDockToggle
            side="left"
            collapsed={leftDockCollapsed}
            label={leftDockCollapsed ? '展开新建工具' : '收起新建工具'}
            onToggle={() => setLeftDockCollapsed((value) => !value)}
          />
          <div
            className={`knowledge-tldraw-sidebar__content${leftDockCollapsed ? ' knowledge-tldraw-sidebar__content--collapsed' : ''}`}
            inert={leftDockCollapsed}
          >
            <>
              <div className="knowledge-tldraw-sidebar__title">新建</div>
              <div className="knowledge-tldraw-sidebar__groups">
                <KnowledgeCanvasScrollbar className="knowledge-tldraw-scrollbar--groups">
                  {toolGroups.map((group) => {
                    const open = openToolGroups[group.id] ?? false;
                    return (
                      <section
                        className={`knowledge-tldraw-tool-group${draggingToolGroupId === group.id ? ' knowledge-tldraw-tool-group--dragging' : ''}`}
                        key={group.id}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => handleToolGroupDrop(group.id, event)}
                      >
                        <button
                          className="knowledge-tldraw-tool-group__header"
                          type="button"
                          draggable
                          aria-expanded={open}
                          aria-label={`${group.label} (draggable)`}
                          title="Reorder group"
                          onDragStart={(event) => handleToolGroupDragStart(group.id, event)}
                          onDragEnd={handleToolGroupDragEnd}
                          onClick={() =>
                            setOpenToolGroups((current) => ({ ...current, [group.id]: !open }))
                          }
                        >
                          <span
                            className="knowledge-tldraw-tool-group__drag-handle"
                            aria-hidden="true"
                          >
                            <svg
                              viewBox="0 0 12 16"
                              width="12"
                              height="16"
                              fill="none"
                              aria-hidden="true"
                            >
                              <circle cx="3" cy="3" r="1.25" fill="currentColor" />
                              <circle cx="9" cy="3" r="1.25" fill="currentColor" />
                              <circle cx="3" cy="8" r="1.25" fill="currentColor" />
                              <circle cx="9" cy="8" r="1.25" fill="currentColor" />
                              <circle cx="3" cy="13" r="1.25" fill="currentColor" />
                              <circle cx="9" cy="13" r="1.25" fill="currentColor" />
                            </svg>
                          </span>
                          <span>{group.label}</span>
                          <svg
                            className="knowledge-tldraw-tool-group__chevron"
                            viewBox="0 0 14 14"
                            width="13"
                            height="13"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d={open ? 'M3.5 8.75L7 5.25L10.5 8.75' : 'M5.25 3.5L8.75 7L5.25 10.5'}
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                        <div
                          className={`knowledge-tldraw-tool-group__items${open ? '' : ' knowledge-tldraw-tool-group__items--closed'}`}
                          inert={!open}
                        >
                          <div>
                            <div className="knowledge-tldraw-tool-group__items-inner">
                              {group.tools.map((tool) => (
                                <button
                                  className="knowledge-tldraw-tool"
                                  key={tool.id}
                                  type="button"
                                  title={tool.description}
                                  onClick={() => {
                                    if (
                                      consumeKnowledgeCanvasClickSuppression(
                                        suppressClickRef.current
                                      )
                                    ) {
                                      return;
                                    }
                                    addShape(tool);
                                  }}
                                  onPointerDown={(event) => handleToolPointerDown(tool, event)}
                                  onPointerMove={handleToolPointerMove}
                                  onPointerUp={handleToolPointerUp}
                                  onPointerCancel={handleToolPointerCancel}
                                >
                                  <KnowledgeToolPreview kind={tool.previewKind} />
                                  <span className="knowledge-tldraw-tool__label">{tool.label}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      </section>
                    );
                  })}
                </KnowledgeCanvasScrollbar>
              </div>
            </>
          </div>
        </aside>
      )}
      <Tldraw
        store={store}
        onMount={onMount}
        shapeUtils={CANVAS_SHAPES}
        locale="zh-cn"
        assetUrls={knowledgeTldrawAssetUrls}
        components={CANVAS_COMPONENTS}
        licenseKey={licenseKey?.trim() || undefined}
      >
        {!readonly && (
          <KnowledgeStylePanel
            editor={editorRef.current}
            collapsed={rightDockCollapsed}
            selectedShapeCount={selectedShapeCount}
            onToggle={() => setRightDockCollapsed((value) => !value)}
            align={align}
            distribute={distribute}
            selectedKnowledgeShapeCount={selectedKnowledgeShapeCount}
            setCustomStyle={setCustomStyle}
          />
        )}
      </Tldraw>
    </div>
  );
}

export function KnowledgeTldrawApp(props: KnowledgeTldrawAppProps) {
  return (
    <KnowledgeRichTextProvider>
      <KnowledgeTldrawAppContent {...props} />
    </KnowledgeRichTextProvider>
  );
}
