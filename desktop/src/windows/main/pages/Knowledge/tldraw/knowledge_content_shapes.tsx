import {
  HTMLContainer,
  Geometry2d,
  Ellipse2d,
  DefaultDashStyle,
  DefaultFillStyle,
  DefaultSizeStyle,
  Polygon2d,
  Rectangle2d,
  ShapeUtil,
  Stadium2d,
  T,
  Vec,
  useValue,
  type RecordProps,
  type TLResizeInfo,
  type TLShapeId,
  type TLShapePartial,
  type TLShape,
} from 'tldraw';
import { getKnowledgeFlowchartGeometryKind } from './knowledge_flowchart_geometry';
import { getCanvasFontStyle, readCanvasFontSizeOverride } from './knowledge_font_size';
import { resizeKnowledgeBox } from './knowledge_canvas_resize';
import { getKnowledgeShapeStyle } from './knowledge_canvas_styles';
import {
  getKnowledgeUmlStereotype,
  hasVisibleSpecialStateLabel,
  isKnowledgeClassLikeKind,
  isSpecialUmlStateKind,
  parseKnowledgeUmlCompartments,
  serializeKnowledgeUmlCompartments,
} from './knowledge_diagram_content';
import {
  isKnowledgeNetworkDeviceCardKind,
  isKnowledgeNetworkKind,
  KnowledgeDiagramSurfaceSvg,
  KnowledgeFlowchartSurfaceSvg,
  KnowledgeNetworkGlyphSvg,
  KnowledgeUmlActorSvg,
} from './knowledge_diagram_graphics';
import { Compartment, EditorState } from '@codemirror/state';
import { defaultHighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  lineNumbers,
  keymap,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { getHTMLFromFragment, getSchema } from '@tiptap/core';
import TiptapStarterKit from '@tiptap/starter-kit';
import TiptapTextAlign from '@tiptap/extension-text-align';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { renderMarkdownPreviewHtml } from '../utils/markdown_enhanced_render';
import {
  createKnowledgeRichTextDocument,
  KNOWLEDGE_RICH_TEXT_PLACEHOLDER,
  parseKnowledgeRichTextDocument,
} from './knowledge_rich_text_content';
import { useKnowledgeRichTextContext } from './knowledge_rich_text_context';
import { KnowledgeCanvasScrollbar } from './knowledge_canvas_scrollbar';
import {
  getKnowledgeCodeLanguageExtension,
  KNOWLEDGE_CODE_LANGUAGES,
  normalizeKnowledgeCodeLanguage,
} from './knowledge_code_language';
import {
  isCanvasCodeLanguageRunnable,
  runCanvasCode,
  type CanvasRunResult,
} from '@/windows/main/utils/knowledge_canvas_runner';

export const KNOWLEDGE_MARKDOWN_SHAPE = 'knowledge-markdown';
export const KNOWLEDGE_CODE_SHAPE = 'knowledge-code';
export const KNOWLEDGE_RICH_TEXT_SHAPE = 'knowledge-rich-text';
export const KNOWLEDGE_FLOWCHART_SHAPE = 'knowledge-flowchart';
export const KNOWLEDGE_DIAGRAM_SHAPE = 'knowledge-diagram';
export const KNOWLEDGE_PAGE_SHAPE = 'knowledge-page-card';
export const KNOWLEDGE_TODO_SHAPE = 'knowledge-todo-card';
export const KNOWLEDGE_ASSET_SHAPE = 'knowledge-asset-card';

declare module '@tldraw/tlschema' {
  interface TLGlobalShapePropsMap {
    [KNOWLEDGE_MARKDOWN_SHAPE]: { w: number; h: number; title: string; markdown: string; fontSize?: number };
    [KNOWLEDGE_CODE_SHAPE]: {
      w: number;
      h: number;
      title: string;
      fontSize?: number;
      code: string;
      language: string;
    };
    [KNOWLEDGE_RICH_TEXT_SHAPE]: { w: number; h: number; title: string; content: string; fontSize?: number };
    [KNOWLEDGE_FLOWCHART_SHAPE]: {
      w: number;
      h: number;
      kind: string;
      label: string;
      fontSize?: number;
      color: string;
      backgroundColor: string;
      labelColor: string;
      fill: string;
      dash: string;
      size: string;
    };
    [KNOWLEDGE_DIAGRAM_SHAPE]: {
      w: number;
      h: number;
      kind: string;
      label: string;
      fontSize?: number;
      color: string;
      backgroundColor: string;
      labelColor: string;
      fill: string;
      dash: string;
      size: string;
    };
    [KNOWLEDGE_PAGE_SHAPE]: { w: number; h: number; title: string; pageId: string };
    [KNOWLEDGE_TODO_SHAPE]: { w: number; h: number; title: string; todoId: string };
    [KNOWLEDGE_ASSET_SHAPE]: {
      w: number;
      h: number;
      title: string;
      assetId: string;
      mimeType: string;
    };
  }
}

type MarkdownShape = TLShape<typeof KNOWLEDGE_MARKDOWN_SHAPE>;
type CodeShape = TLShape<typeof KNOWLEDGE_CODE_SHAPE>;
type RichTextShape = TLShape<typeof KNOWLEDGE_RICH_TEXT_SHAPE>;
type FlowchartShape = TLShape<typeof KNOWLEDGE_FLOWCHART_SHAPE>;
type DiagramShape = TLShape<typeof KNOWLEDGE_DIAGRAM_SHAPE>;
type PageShape = TLShape<typeof KNOWLEDGE_PAGE_SHAPE>;
type TodoShape = TLShape<typeof KNOWLEDGE_TODO_SHAPE>;
type AssetShape = TLShape<typeof KNOWLEDGE_ASSET_SHAPE>;

function KnowledgeContentTitle({
  title,
  shapeId,
  shapeType,
  editor,
  editable,
}: {
  title: string;
  shapeId: TLShapeId;
  shapeType: TLShape['type'];
  editor: KnowledgeMarkdownShapeUtil['editor'];
  editable: boolean;
}) {
  if (!editable) return <span className="knowledge-tldraw-shape__eyebrow">{title}</span>;
  return (
    <input
      className="knowledge-tldraw-shape__title-input"
      aria-label="内容块名称"
      value={title}
      placeholder="内容块名称"
      onPointerDown={(event) => {
        editor.markEventAsHandled(event);
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
      onChange={(event) =>
        editor.updateShape({
          id: shapeId,
          type: shapeType,
          props: { title: event.currentTarget.value },
        } as never)
      }
    />
  );
}

abstract class KnowledgeBoxShapeUtil<Shape extends TLShape> extends ShapeUtil<Shape> {
  override getGeometry(shape: Shape): Geometry2d {
    return new Rectangle2d({
      width: Number((shape.props as { w: number }).w),
      height: Number((shape.props as { h: number }).h),
      isFilled: true,
    });
  }

  override getIndicatorPath(): undefined {
    return undefined;
  }

  override canEdit(shape: Shape) {
    return !shape.isLocked;
  }

  override canResize(shape: Shape) {
    return !shape.isLocked;
  }

  override onResize(shape: Shape, info: TLResizeInfo<Shape>) {
    const props = shape.props as { w: number; h: number };
    return {
      props: {
        ...(shape.props as object),
        ...resizeKnowledgeBox({ w: Number(props.w), h: Number(props.h) }, info.scaleX, info.scaleY),
      } as Shape['props'],
    } as Omit<TLShapePartial<Shape>, 'id' | 'type'>;
  }
}

function getContentFontStyle(shape: TLShape): CSSProperties | undefined {
  return getCanvasFontStyle(readCanvasFontSizeOverride(shape)) as CSSProperties | undefined;
}

function getKnowledgeShapeStyleProps(shape: {
  props: {
    color?: string;
    backgroundColor?: string;
    labelColor?: string;
    fill?: string;
    dash?: string;
    size?: string;
  };
}) {
  return getKnowledgeShapeStyle(shape.props);
}

export class KnowledgeMarkdownShapeUtil extends KnowledgeBoxShapeUtil<MarkdownShape> {
  static override type = KNOWLEDGE_MARKDOWN_SHAPE;
  static override props: RecordProps<MarkdownShape> = {
    fontSize: T.number.optional(),
    w: T.number,
    h: T.number,
    title: T.string,
    markdown: T.string,
  };

  override getDefaultProps(): MarkdownShape['props'] {
    return { w: 360, h: 240, title: 'Markdown', markdown: '# Markdown' };
  }

  override component(shape: MarkdownShape) {
    return <MarkdownShapeBody shape={shape} editor={this.editor} />;
  }
}

export class KnowledgeCodeShapeUtil extends KnowledgeBoxShapeUtil<CodeShape> {
  static override type = KNOWLEDGE_CODE_SHAPE;
  static override props: RecordProps<CodeShape> = {
    fontSize: T.number.optional(),
    w: T.number,
    h: T.number,
    title: T.string,
    code: T.string,
    language: T.string,
  };

  override getDefaultProps(): CodeShape['props'] {
    return { w: 440, h: 260, title: '代码块', code: '', language: 'javascript' };
  }

  override component(shape: CodeShape) {
    return <CodeShapeBody shape={shape} editor={this.editor} />;
  }
}

export class KnowledgeRichTextShapeUtil extends KnowledgeBoxShapeUtil<RichTextShape> {
  static override type = KNOWLEDGE_RICH_TEXT_SHAPE;
  static override props: RecordProps<RichTextShape> = {
    fontSize: T.number.optional(),
    w: T.number,
    h: T.number,
    title: T.string,
    content: T.string,
  };

  override getDefaultProps(): RichTextShape['props'] {
    return { w: 420, h: 260, title: '富文本', content: createKnowledgeRichTextDocument() };
  }

  override component(shape: RichTextShape) {
    return <RichTextShapeBody shape={shape} editor={this.editor} />;
  }
}

export class KnowledgeFlowchartShapeUtil extends KnowledgeBoxShapeUtil<FlowchartShape> {
  static override type = KNOWLEDGE_FLOWCHART_SHAPE;
  static override props: RecordProps<FlowchartShape> = {
    fontSize: T.number.optional(),
    w: T.number,
    h: T.number,
    kind: T.string,
    label: T.string,
    color: T.string,
    backgroundColor: T.string,
    labelColor: T.string,
    fill: DefaultFillStyle,
    dash: DefaultDashStyle,
    size: DefaultSizeStyle,
  };

  override getDefaultProps(): FlowchartShape['props'] {
    return {
      w: 180,
      h: 90,
      kind: 'process',
      label: '处理',
      color: 'blue',
      backgroundColor: 'blue',
      labelColor: 'black',
      fill: 'semi',
      dash: 'solid',
      size: 'm',
    };
  }

  override getGeometry(shape: FlowchartShape) {
    const width = Number(shape.props.w);
    const height = Number(shape.props.h);
    const isFilled = true;
    switch (getKnowledgeFlowchartGeometryKind(shape.props.kind)) {
      case 'stadium':
        return new Stadium2d({ width, height, isFilled });
      case 'ellipse':
      case 'uml-use-case':
      case 'uml-initial':
      case 'uml-final':
        return new Ellipse2d({ width, height, isFilled });
      case 'diamond':
        return new Polygon2d({
          points: [
            new Vec(width / 2, 0),
            new Vec(width, height / 2),
            new Vec(width / 2, height),
            new Vec(0, height / 2),
          ],
          isFilled,
        });
      case 'parallelogram':
        return new Polygon2d({
          points: [
            new Vec(width * 0.16, 0),
            new Vec(width, 0),
            new Vec(width * 0.84, height),
            new Vec(0, height),
          ],
          isFilled,
        });
      case 'hexagon':
        return new Polygon2d({
          points: [
            new Vec(width * 0.25, 0),
            new Vec(width * 0.75, 0),
            new Vec(width, height / 2),
            new Vec(width * 0.75, height),
            new Vec(width * 0.25, height),
            new Vec(0, height / 2),
          ],
          isFilled,
        });
      case 'rectangle':
      case 'document':
      case 'database':
      case 'subprocess':
      case 'cloud':
      case 'uml-actor':
      default:
        return new Rectangle2d({ width, height, isFilled });
    }
  }

  override component(shape: FlowchartShape) {
    return (
      <FlowchartShapeBody
        shape={shape}
        editor={this.editor}
        style={{ ...getKnowledgeShapeStyleProps(shape), ...getContentFontStyle(shape) }}
      />
    );
  }
}

export class KnowledgeDiagramShapeUtil extends KnowledgeBoxShapeUtil<DiagramShape> {
  static override type = KNOWLEDGE_DIAGRAM_SHAPE;
  static override props: RecordProps<DiagramShape> = {
    fontSize: T.number.optional(),
    w: T.number,
    h: T.number,
    kind: T.string,
    label: T.string,
    color: T.string,
    backgroundColor: T.string,
    labelColor: T.string,
    fill: DefaultFillStyle,
    dash: DefaultDashStyle,
    size: DefaultSizeStyle,
  };

  override getDefaultProps(): DiagramShape['props'] {
    return {
      w: 180,
      h: 110,
      kind: 'uml-class',
      label: '节点',
      color: 'blue',
      backgroundColor: 'blue',
      labelColor: 'black',
      fill: 'semi',
      dash: 'solid',
      size: 'm',
    };
  }

  override getGeometry(shape: DiagramShape) {
    const width = Number(shape.props.w);
    const height = Number(shape.props.h);
    switch (getKnowledgeFlowchartGeometryKind(shape.props.kind)) {
      case 'uml-use-case':
        return new Ellipse2d({ width, height, isFilled: true });
      case 'uml-initial':
      case 'uml-final':
        return new Ellipse2d({ width, height, isFilled: true });
      case 'uml-actor':
        return new Rectangle2d({ width, height, isFilled: true });
      case 'cloud':
        return new Stadium2d({ width, height, isFilled: true });
      case 'cylinder':
        return new Rectangle2d({ width, height, isFilled: true });
      case 'hexagon':
        return new Polygon2d({
          points: [
            new Vec(width * 0.25, 0),
            new Vec(width * 0.75, 0),
            new Vec(width, height / 2),
            new Vec(width * 0.75, height),
            new Vec(width * 0.25, height),
            new Vec(0, height / 2),
          ],
          isFilled: true,
        });
      default:
        return new Rectangle2d({ width, height, isFilled: true });
    }
  }

  override component(shape: DiagramShape) {
    return (
      <DiagramShapeBody
        shape={shape}
        editor={this.editor}
        style={{ ...getKnowledgeShapeStyleProps(shape), ...getContentFontStyle(shape) }}
      />
    );
  }
}

export class KnowledgePageShapeUtil extends KnowledgeBoxShapeUtil<PageShape> {
  static override type = KNOWLEDGE_PAGE_SHAPE;
  static override props: RecordProps<PageShape> = {
    w: T.number,
    h: T.number,
    title: T.string,
    pageId: T.string,
  };

  override getDefaultProps(): PageShape['props'] {
    return { w: 260, h: 110, title: '知识页面', pageId: '' };
  }

  override component(shape: PageShape) {
    return (
      <HTMLContainer className="knowledge-tldraw-shape knowledge-tldraw-shape--reference">
        <header>知识页面</header>
        <strong>{shape.props.title}</strong>
      </HTMLContainer>
    );
  }
}

export class KnowledgeTodoShapeUtil extends KnowledgeBoxShapeUtil<TodoShape> {
  static override type = KNOWLEDGE_TODO_SHAPE;
  static override props: RecordProps<TodoShape> = {
    w: T.number,
    h: T.number,
    title: T.string,
    todoId: T.string,
  };

  override getDefaultProps(): TodoShape['props'] {
    return { w: 260, h: 100, title: 'Todo', todoId: '' };
  }

  override component(shape: TodoShape) {
    return (
      <HTMLContainer className="knowledge-tldraw-shape knowledge-tldraw-shape--reference">
        <header>Todo</header>
        <strong>{shape.props.title}</strong>
      </HTMLContainer>
    );
  }
}

export class KnowledgeAssetShapeUtil extends KnowledgeBoxShapeUtil<AssetShape> {
  static override type = KNOWLEDGE_ASSET_SHAPE;
  static override props: RecordProps<AssetShape> = {
    w: T.number,
    h: T.number,
    title: T.string,
    assetId: T.string,
    mimeType: T.string,
  };

  override getDefaultProps(): AssetShape['props'] {
    return { w: 280, h: 100, title: '附件', assetId: '', mimeType: '' };
  }

  override component(shape: AssetShape) {
    const image = shape.props.mimeType.startsWith('image/');
    return (
      <HTMLContainer className="knowledge-tldraw-shape knowledge-tldraw-shape--reference">
        <header>{image ? '图片' : '附件'}</header>
        <strong>{shape.props.title}</strong>
      </HTMLContainer>
    );
  }
}

function MarkdownShapeBody({
  shape,
  editor,
}: {
  shape: MarkdownShape;
  editor: KnowledgeMarkdownShapeUtil['editor'];
}) {
  const [preview, setPreview] = useState(true);
  const markdownEditorRef = useRef<HTMLTextAreaElement>(null);
  const editable = !shape.isLocked && !editor.getIsReadonly();

  useLayoutEffect(() => {
    const textarea = markdownEditorRef.current;
    if (!textarea) return;
    textarea.style.height = '0px';
    textarea.style.height = `${Math.max(
      textarea.scrollHeight,
      textarea.parentElement?.clientHeight ?? 0
    )}px`;
  }, [shape.props.markdown, shape.props.w, shape.props.h, shape.props.fontSize]);

  return (
    <HTMLContainer className="knowledge-tldraw-shape knowledge-tldraw-shape--markdown" style={getContentFontStyle(shape)}>
      <header className="knowledge-tldraw-shape__header">
        <div className="knowledge-tldraw-shape__header-main">
          <KnowledgeContentTitle
            title={shape.props.title}
            shapeId={shape.id}
            shapeType={shape.type}
            editor={editor}
            editable={editable}
          />
        </div>
        <span className="knowledge-tldraw-shape__meta">{preview ? '双击内容编辑' : '编辑中'}</span>
      </header>
      {preview ? (
        <KnowledgeCanvasScrollbar className="knowledge-tldraw-content-scrollbar knowledge-tldraw-content-scrollbar--markdown">
          <div
            className="knowledge-tldraw-markdown-preview"
            dangerouslySetInnerHTML={{ __html: renderMarkdownPreviewHtml(shape.props.markdown) }}
            onPointerDown={(event) => {
              editor.markEventAsHandled(event);
              event.stopPropagation();
            }}
            onDoubleClick={(event) => {
              editor.markEventAsHandled(event);
              event.stopPropagation();
              setPreview(false);
            }}
          />
        </KnowledgeCanvasScrollbar>
      ) : (
        <KnowledgeCanvasScrollbar className="knowledge-tldraw-content-scrollbar knowledge-tldraw-content-scrollbar--markdown knowledge-tldraw-content-scrollbar--editor">
          <textarea
            ref={markdownEditorRef}
            className="knowledge-tldraw-shape__editor"
            aria-label="Markdown content"
            autoFocus
            value={shape.props.markdown}
            onPointerDown={(event) => {
              editor.markEventAsHandled(event);
              event.stopPropagation();
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') {
                event.preventDefault();
                setPreview(true);
              }
            }}
            onBlur={() => setPreview(true)}
            onFocus={() => editor.select(shape.id)}
            onChange={(event) =>
              editor.updateShape({
                id: shape.id,
                type: shape.type,
                props: { markdown: event.currentTarget.value },
              })
            }
          />
        </KnowledgeCanvasScrollbar>
      )}
    </HTMLContainer>
  );
}

const richTextExtensions = [
  TiptapStarterKit.configure({
    link: { openOnClick: false, autolink: true, linkOnPaste: true },
  }),
  TiptapTextAlign.configure({ types: ['heading', 'paragraph'] }),
  TaskList,
  TaskItem.configure({ nested: true }),
];
const richTextSchema = getSchema(richTextExtensions);

function readRichTextNode(content: string) {
  try {
    const node = richTextSchema.nodeFromJSON(parseKnowledgeRichTextDocument(content));
    node.check();
    return node;
  } catch {
    return richTextSchema.topNodeType.createAndFill()!;
  }
}

function RichTextPreview({ content }: { content: string }) {
  const html = useMemo(() => {
    const node = readRichTextNode(content);
    return node.childCount === 1 && node.firstChild?.isTextblock && !node.firstChild.childCount
      ? ''
      : getHTMLFromFragment(node.content, richTextSchema);
  }, [content]);
  return (
    <KnowledgeCanvasScrollbar className="knowledge-tldraw-content-scrollbar">
      <div className="knowledge-tldraw-rich-text-editor">
        {html ? (
          <div className="tiptap" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <span className="knowledge-tldraw-rich-text-placeholder">
            {KNOWLEDGE_RICH_TEXT_PLACEHOLDER}
          </span>
        )}
      </div>
    </KnowledgeCanvasScrollbar>
  );
}

function RichTextShapeBody({
  shape,
  editor,
}: {
  shape: RichTextShape;
  editor: KnowledgeRichTextShapeUtil['editor'];
}) {
  const writable = useValue(
    'rich text writable',
    () => !editor.getIsReadonly() && !shape.isLocked,
    [editor, shape.isLocked]
  );
  const selected = useValue(
    'rich text selected',
    () => editor.getOnlySelectedShapeId() === shape.id,
    [editor, shape.id]
  );
  const editing = useValue('rich text editing', () => editor.getEditingShapeId() === shape.id, [
    editor,
    shape.id,
  ]);
  return (
    <HTMLContainer
      className="knowledge-tldraw-shape knowledge-tldraw-shape--rich-text"
      style={getContentFontStyle(shape)}
      onDoubleClick={(event) => {
        if (!writable || editing) return;
        editor.markEventAsHandled(event);
        event.stopPropagation();
        editor.select(shape.id);
        editor.setEditingShape(shape.id);
      }}
    >
      <header className="knowledge-tldraw-shape__header">
        <KnowledgeContentTitle
          title={shape.props.title}
          shapeId={shape.id}
          shapeType={shape.type}
          editor={editor}
          editable={writable}
        />
        {writable && (
          <span className="knowledge-tldraw-shape__meta">
            {editing ? '编辑中' : '双击内容编辑'}
          </span>
        )}
      </header>
      {writable && selected ? (
        <RichTextEditor shape={shape} editor={editor} editing={editing} />
      ) : (
        <RichTextPreview content={shape.props.content} />
      )}
    </HTMLContainer>
  );
}

function RichTextEditor({
  shape,
  editor,
  editing,
}: {
  shape: RichTextShape;
  editor: KnowledgeRichTextShapeUtil['editor'];
  editing: boolean;
}) {
  const { register } = useKnowledgeRichTextContext();
  const tiptap = useEditor({
    extensions: richTextExtensions,
    content: readRichTextNode(shape.props.content).toJSON(),
    editable: false,
    injectCSS: false,
    immediatelyRender: false,
    editorProps: { attributes: { 'aria-label': '富文本内容' } },
    onUpdate: ({ editor: nextEditor }) => {
      const current = editor.getShape<RichTextShape>(shape.id);
      const content = JSON.stringify(nextEditor.getJSON());
      if (
        current &&
        !current.isLocked &&
        !editor.getIsReadonly() &&
        content !== current.props.content
      ) {
        editor.updateShape({ id: shape.id, type: shape.type, props: { content } });
      }
    },
  });

  const beginEditing = useCallback(() => {
    const current = editor.getShape(shape.id);
    if (!tiptap || !current || current.isLocked || editor.getIsReadonly()) return;
    if (editor.getEditingShapeId() !== shape.id) {
      editor.select(shape.id);
      editor.setEditingShape(shape.id);
      tiptap.setEditable(true, false);
    }
  }, [editor, shape.id, tiptap]);

  useEffect(() => {
    if (tiptap) return register(shape.id, { editor: tiptap, beginEditing });
  }, [beginEditing, register, shape.id, tiptap]);

  useEffect(() => {
    if (!tiptap) return;
    if (JSON.stringify(tiptap.getJSON()) !== shape.props.content) {
      tiptap.commands.setContent(readRichTextNode(shape.props.content).toJSON(), {
        emitUpdate: false,
      });
    }
  }, [shape.props.content, tiptap]);

  useEffect(() => {
    if (!tiptap) return;
    tiptap.setEditable(editing, false);
    if (editing && !tiptap.isFocused) tiptap.commands.focus();
  }, [editing, tiptap]);

  return (
    <KnowledgeCanvasScrollbar className="knowledge-tldraw-content-scrollbar">
      <div
        className={`knowledge-tldraw-rich-text-editor${editing ? ' knowledge-tldraw-rich-text-editor--editing' : ''}`}
        onPointerDown={(event) => {
          if (!editing) return;
          editor.markEventAsHandled(event);
          event.stopPropagation();
        }}
        onKeyDown={(event) => {
          if (!editing) return;
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            editor.setEditingShape(null);
            editor.focus();
          }
        }}
        onBlur={(event) => {
          if (!editing) return;
          const nextTarget = event.relatedTarget;
          if (
            nextTarget instanceof HTMLElement &&
            (event.currentTarget.contains(nextTarget) ||
              nextTarget.closest('.knowledge-tldraw-rich-text-dock'))
          )
            return;
          editor.setEditingShape(null);
        }}
      >
        {tiptap?.isEmpty && !editing && (
          <span className="knowledge-tldraw-rich-text-placeholder">
            {KNOWLEDGE_RICH_TEXT_PLACEHOLDER}
          </span>
        )}
        <EditorContent editor={tiptap} />
      </div>
    </KnowledgeCanvasScrollbar>
  );
}

type UmlEditSection = 'name' | 'attributes' | 'operations';

function DiagramShapeBody({
  shape,
  editor,
  style,
}: {
  shape: DiagramShape;
  editor: KnowledgeDiagramShapeUtil['editor'];
  style: CSSProperties;
}) {
  const writable = useValue(
    'diagram shape writable',
    () => !editor.getIsReadonly() && !shape.isLocked,
    [editor, shape.isLocked]
  );
  const editing = useValue(
    'diagram shape editing',
    () => writable && editor.getEditingShapeId() === shape.id,
    [editor, shape.id, writable]
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const attrInputRef = useRef<HTMLTextAreaElement | null>(null);
  const opInputRef = useRef<HTMLTextAreaElement | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const singleInputRef = useRef<HTMLInputElement | null>(null);
  const preferredSectionRef = useRef<UmlEditSection>('name');
  const editingStartedAtRef = useRef(0);

  const kind = shape.props.kind;
  const width = Number(shape.props.w);
  const height = Number(shape.props.h);
  const classLike = isKnowledgeClassLikeKind(kind);
  const multilineNode = kind === 'uml-note';
  const isActor = kind === 'uml-actor';
  const isSpecialState = isSpecialUmlStateKind(kind);
  const isNetworkDevice = isKnowledgeNetworkDeviceCardKind(kind);
  const isInternet = kind === 'network-internet';
  const stereotype = getKnowledgeUmlStereotype(kind);
  const compartments = useMemo(
    () => (classLike ? parseKnowledgeUmlCompartments(shape.props.label, kind) : null),
    [classLike, kind, shape.props.label]
  );

  const updateLabel = useCallback(
    (label: string) => {
      editor.updateShape({ id: shape.id, type: shape.type, props: { label } });
    },
    [editor, shape.id, shape.type]
  );

  const enterEditing = useCallback(
    (section: UmlEditSection = 'name') => {
      if (!writable) return;
      preferredSectionRef.current = section;
      editor.select(shape.id);
      if (editor.getEditingShapeId() !== shape.id) {
        editor.setEditingShape(shape.id);
      }
    },
    [editor, shape.id, writable]
  );

  const exitEditing = useCallback(() => {
    if (editor.getEditingShapeId() === shape.id) {
      editor.setEditingShape(null);
    }
    preferredSectionRef.current = 'name';
  }, [editor, shape.id]);

  useEffect(() => {
    if (!editing) return;
    editingStartedAtRef.current = Date.now();
    const focusTarget = () => {
      const target = classLike
        ? preferredSectionRef.current === 'attributes'
          ? attrInputRef.current
          : preferredSectionRef.current === 'operations'
            ? opInputRef.current
            : nameInputRef.current
        : multilineNode
          ? textAreaRef.current
          : singleInputRef.current;
      if (!target) return;
      target.focus({ preventScroll: true });
      if (target instanceof HTMLInputElement) {
        target.select();
      } else {
        target.setSelectionRange(target.value.length, target.value.length);
      }
    };
    focusTarget();
    const frameId = requestAnimationFrame(focusTarget);
    return () => cancelAnimationFrame(frameId);
  }, [classLike, editing, multilineNode]);

  const handleFieldBlur = (event: React.FocusEvent<HTMLElement>) => {
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && containerRef.current?.contains(nextTarget)) {
      return;
    }
    if (Date.now() - editingStartedAtRef.current < 160 && editor.getEditingShapeId() === shape.id) {
      const currentElement = event.currentTarget;
      requestAnimationFrame(() => {
        if (editor.getEditingShapeId() === shape.id && currentElement.isConnected) {
          currentElement.focus({ preventScroll: true });
        }
      });
      return;
    }
    exitEditing();
  };

  const stopCanvasEvent = (event: React.SyntheticEvent) => {
    editor.markEventAsHandled(event);
    event.stopPropagation();
  };

  const updateCompartment = (key: UmlEditSection, value: string) => {
    const current = parseKnowledgeUmlCompartments(shape.props.label, kind);
    updateLabel(
      serializeKnowledgeUmlCompartments({
        ...current,
        [key]: value,
      })
    );
  };

  const attributeLines = compartments
    ? compartments.attributes
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
  const operationLines = compartments
    ? compartments.operations
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  return (
    <HTMLContainer
      className={`knowledge-tldraw-shape knowledge-tldraw-shape--diagram knowledge-tldraw-shape--${kind}${isKnowledgeNetworkKind(kind) ? ' knowledge-tldraw-shape--network' : ''}${editing ? ' knowledge-tldraw-shape--editing' : ''}`}
      style={style}
      data-label-color={shape.props.labelColor ?? 'black'}
      data-fill={shape.props.fill ?? 'semi'}
      data-dash={shape.props.dash ?? 'solid'}
      onDoubleClick={(event) => {
        if (!writable) return;
        stopCanvasEvent(event);
        enterEditing('name');
      }}
    >
      <div ref={containerRef} className="knowledge-tldraw-diagram-inner">
        <KnowledgeDiagramSurfaceSvg kind={kind} width={width} height={height} />
        {classLike && compartments ? (
          <div className="knowledge-tldraw-uml-box">
            <div
              className="knowledge-tldraw-uml-box__header"
              onDoubleClick={(event) => {
                if (!writable) return;
                stopCanvasEvent(event);
                enterEditing('name');
              }}
            >
              {stereotype && <span className="knowledge-tldraw-uml-stereotype">{stereotype}</span>}
              {editing ? (
                <input
                  ref={nameInputRef}
                  className="knowledge-tldraw-uml-input knowledge-tldraw-uml-input--title"
                  aria-label="UML class name"
                  value={compartments.name}
                  placeholder="名称"
                  onPointerDown={stopCanvasEvent}
                  onClick={stopCanvasEvent}
                  onDoubleClick={stopCanvasEvent}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      exitEditing();
                    } else if (event.key === 'Enter') {
                      event.preventDefault();
                      (kind === 'uml-interface'
                        ? opInputRef.current
                        : attrInputRef.current
                      )?.focus();
                    }
                  }}
                  onBlur={handleFieldBlur}
                  onChange={(event) => updateCompartment('name', event.currentTarget.value)}
                />
              ) : (
                <span className="knowledge-tldraw-diagram-label">
                  {compartments.name || '未命名'}
                </span>
              )}
            </div>
            {(kind !== 'uml-interface' || editing || attributeLines.length > 0) && (
              <>
                <span className="knowledge-tldraw-diagram-divider" />
                <div
                  className="knowledge-tldraw-uml-box__section"
                  onDoubleClick={(event) => {
                    if (!writable) return;
                    stopCanvasEvent(event);
                    enterEditing('attributes');
                  }}
                >
                  {editing ? (
                    <textarea
                      ref={attrInputRef}
                      className="knowledge-tldraw-uml-textarea"
                      aria-label="UML attributes"
                      rows={Math.max(2, attributeLines.length)}
                      value={compartments.attributes}
                      placeholder="+ attribute: Type"
                      onPointerDown={stopCanvasEvent}
                      onClick={stopCanvasEvent}
                      onDoubleClick={stopCanvasEvent}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          exitEditing();
                        }
                      }}
                      onBlur={handleFieldBlur}
                      onChange={(event) =>
                        updateCompartment('attributes', event.currentTarget.value)
                      }
                    />
                  ) : attributeLines.length > 0 ? (
                    attributeLines.map((line, index) => (
                      <span className="knowledge-tldraw-diagram-detail" key={`${index}-${line}`}>
                        {line}
                      </span>
                    ))
                  ) : (
                    <span className="knowledge-tldraw-diagram-detail knowledge-tldraw-diagram-detail--muted">
                      (无属性)
                    </span>
                  )}
                </div>
              </>
            )}
            <span className="knowledge-tldraw-diagram-divider" />
            <div
              className="knowledge-tldraw-uml-box__section"
              onDoubleClick={(event) => {
                if (!writable) return;
                stopCanvasEvent(event);
                enterEditing('operations');
              }}
            >
              {editing ? (
                <textarea
                  ref={opInputRef}
                  className="knowledge-tldraw-uml-textarea"
                  aria-label="UML operations"
                  rows={Math.max(2, operationLines.length)}
                  value={compartments.operations}
                  placeholder="+ operation(): void"
                  onPointerDown={stopCanvasEvent}
                  onClick={stopCanvasEvent}
                  onDoubleClick={stopCanvasEvent}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      exitEditing();
                    }
                  }}
                  onBlur={handleFieldBlur}
                  onChange={(event) => updateCompartment('operations', event.currentTarget.value)}
                />
              ) : operationLines.length > 0 ? (
                operationLines.map((line, index) => (
                  <span className="knowledge-tldraw-diagram-detail" key={`${index}-${line}`}>
                    {line}
                  </span>
                ))
              ) : (
                <span className="knowledge-tldraw-diagram-detail knowledge-tldraw-diagram-detail--muted">
                  (无操作)
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="knowledge-tldraw-diagram-body">
            {isActor && <KnowledgeUmlActorSvg />}
            {(isNetworkDevice || isInternet) && <KnowledgeNetworkGlyphSvg kind={kind} />}
            {editing ? (
              multilineNode ? (
                <textarea
                  ref={textAreaRef}
                  className="knowledge-tldraw-flowchart-label knowledge-tldraw-flowchart-label--editing knowledge-tldraw-flowchart-label--multiline"
                  aria-label="Diagram node text"
                  value={shape.props.label}
                  onPointerDown={stopCanvasEvent}
                  onClick={stopCanvasEvent}
                  onDoubleClick={stopCanvasEvent}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      exitEditing();
                    }
                  }}
                  onBlur={handleFieldBlur}
                  onChange={(event) => updateLabel(event.currentTarget.value)}
                />
              ) : (
                <input
                  ref={singleInputRef}
                  className={`knowledge-tldraw-flowchart-label knowledge-tldraw-flowchart-label--editing${isSpecialState ? ' knowledge-tldraw-flowchart-label--floating' : ''}`}
                  aria-label="Diagram node text"
                  value={shape.props.label}
                  onPointerDown={stopCanvasEvent}
                  onClick={stopCanvasEvent}
                  onDoubleClick={stopCanvasEvent}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Escape' || event.key === 'Enter') {
                      event.preventDefault();
                      exitEditing();
                    }
                  }}
                  onBlur={handleFieldBlur}
                  onChange={(event) => updateLabel(event.currentTarget.value)}
                />
              )
            ) : (
              hasVisibleSpecialStateLabel(shape.props.label, kind) && (
                <span
                  className={`knowledge-tldraw-diagram-label${isSpecialState ? ' knowledge-tldraw-diagram-label--caption' : ''}`}
                >
                  {shape.props.label}
                </span>
              )
            )}
          </div>
        )}
      </div>
    </HTMLContainer>
  );
}

function FlowchartShapeBody({
  shape,
  editor,
  style,
}: {
  shape: FlowchartShape;
  editor: KnowledgeFlowchartShapeUtil['editor'];
  style: CSSProperties;
}) {
  const writable = useValue(
    'flowchart shape writable',
    () => !editor.getIsReadonly() && !shape.isLocked,
    [editor, shape.isLocked]
  );
  const editing = useValue(
    'flowchart shape editing',
    () => writable && editor.getEditingShapeId() === shape.id,
    [editor, shape.id, writable]
  );

  const inputRef = useRef<HTMLInputElement | null>(null);
  const editingStartedAtRef = useRef(0);
  const isInputOutput = shape.props.kind === 'input-output';
  const isDecision = shape.props.kind === 'decision';
  const width = Number(shape.props.w);
  const height = Number(shape.props.h);

  const updateLabel = (label: string) => {
    editor.updateShape({
      id: shape.id,
      type: shape.type,
      props: { label },
    });
  };

  useEffect(() => {
    if (!editing) return;
    editingStartedAtRef.current = Date.now();
    const focusInput = () => {
      if (!inputRef.current) return;
      inputRef.current.focus({ preventScroll: true });
      inputRef.current.select();
    };
    focusInput();
    const frameId = requestAnimationFrame(focusInput);
    return () => cancelAnimationFrame(frameId);
  }, [editing]);

  const stopCanvasEvent = (event: React.SyntheticEvent) => {
    editor.markEventAsHandled(event);
    event.stopPropagation();
  };

  return (
    <HTMLContainer
      className={`knowledge-tldraw-shape knowledge-tldraw-shape--flowchart knowledge-tldraw-shape--${shape.props.kind}${editing ? ' knowledge-tldraw-shape--editing' : ''}`}
      style={style}
      data-label-color={shape.props.labelColor ?? 'black'}
      data-fill={shape.props.fill ?? 'semi'}
      data-dash={shape.props.dash ?? 'solid'}
      onDoubleClick={(event) => {
        if (!writable) return;
        stopCanvasEvent(event);
        editor.select(shape.id);
        editor.setEditingShape(shape.id);
      }}
    >
      {isInputOutput || isDecision ? (
        <svg
          className="knowledge-tldraw-flowchart-border"
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
          focusable="false"
        >
          <polygon
            points={
              isDecision
                ? `${width / 2},0 ${width},${height / 2} ${width / 2},${height} 0,${height / 2}`
                : `${width * 0.16},0 ${width},0 ${width * 0.84},${height} 0,${height}`
            }
          />
        </svg>
      ) : (
        <KnowledgeFlowchartSurfaceSvg kind={shape.props.kind} width={width} height={height} />
      )}
      {editing ? (
        <input
          ref={inputRef}
          className="knowledge-tldraw-flowchart-label knowledge-tldraw-flowchart-label--editing"
          aria-label="Flowchart node text"
          value={shape.props.label}
          onPointerDown={stopCanvasEvent}
          onClick={stopCanvasEvent}
          onDoubleClick={stopCanvasEvent}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Escape' || event.key === 'Enter') {
              event.preventDefault();
              editor.setEditingShape(null);
            }
          }}
          onBlur={() => {
            if (
              Date.now() - editingStartedAtRef.current < 160 &&
              editor.getEditingShapeId() === shape.id
            ) {
              requestAnimationFrame(() => {
                if (editor.getEditingShapeId() === shape.id && inputRef.current?.isConnected) {
                  inputRef.current.focus({ preventScroll: true });
                }
              });
              return;
            }
            if (editor.getEditingShapeId() === shape.id) {
              editor.setEditingShape(null);
            }
          }}
          onChange={(event) => updateLabel(event.currentTarget.value)}
        />
      ) : (
        <span className="knowledge-tldraw-flowchart-label">{shape.props.label}</span>
      )}
    </HTMLContainer>
  );
}

function CodeShapeBody({
  shape,
  editor,
}: {
  shape: CodeShape;
  editor: KnowledgeCodeShapeUtil['editor'];
}) {
  const [result, setResult] = useState<CanvasRunResult | null>(null);
  const [running, setRunning] = useState(false);
  const runnable = isCanvasCodeLanguageRunnable(shape.props.language);
  const editable = !shape.isLocked && !editor.getIsReadonly();
  const run = async () => {
    if (running || !isCanvasCodeLanguageRunnable(shape.props.language)) return;
    setRunning(true);
    try {
      setResult(await runCanvasCode(shape.props.code));
    } finally {
      setRunning(false);
    }
  };
  return (
    <HTMLContainer className="knowledge-tldraw-shape knowledge-tldraw-shape--code" style={getContentFontStyle(shape)}>
      <header className="knowledge-tldraw-shape__header">
        <div className="knowledge-tldraw-shape__header-main">
          <KnowledgeContentTitle
            title={shape.props.title}
            shapeId={shape.id}
            shapeType={shape.type}
            editor={editor}
            editable={editable}
          />
          <select
            className="knowledge-tldraw-shape__language-select"
            aria-label="Code language"
            value={normalizeKnowledgeCodeLanguage(shape.props.language)}
            onPointerDown={(event) => {
              editor.markEventAsHandled(event);
              event.stopPropagation();
            }}
            onChange={(event) =>
              editor.updateShape({
                id: shape.id,
                type: shape.type,
                props: { language: event.currentTarget.value },
              })
            }
          >
            {KNOWLEDGE_CODE_LANGUAGES.map((language) => (
              <option key={language.value} value={language.value}>
                {language.label}
              </option>
            ))}
          </select>
        </div>
        {runnable && (
          <button
            className="knowledge-tldraw-shape__action knowledge-tldraw-shape__action--primary"
            type="button"
            disabled={running}
            onPointerDown={(event) => {
              editor.markEventAsHandled(event);
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              void run();
            }}
          >
            {running ? 'Running' : 'Run'}
          </button>
        )}
      </header>
      <KnowledgeCanvasScrollbar className="knowledge-tldraw-content-scrollbar">
        <CodeMirrorEditor
          code={shape.props.code}
          language={shape.props.language}
          onChange={(code) => {
            if (code !== shape.props.code) {
              editor.updateShape({ id: shape.id, type: shape.type, props: { code } });
            }
          }}
          onFocus={() => editor.select(shape.id)}
          onPointerDown={(event) => {
            editor.markEventAsHandled(event);
            event.stopPropagation();
          }}
        />
      </KnowledgeCanvasScrollbar>
      {result && (
        <div
          className={`knowledge-tldraw-code-output${result.error ? ' knowledge-tldraw-code-output--error' : ''}`}
        >
          <span className="knowledge-tldraw-code-output__label">Output</span>
          <pre>{result.error || result.output || result.status}</pre>
        </div>
      )}
    </HTMLContainer>
  );
}

function CodeMirrorEditor({
  code,
  language,
  onChange,
  onFocus,
  onPointerDown,
}: {
  code: string;
  language: string;
  onChange: (value: string) => void;
  onFocus: () => void;
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartment = useRef(new Compartment());
  const callbacksRef = useRef({ onChange, onFocus });
  callbacksRef.current = { onChange, onFocus };

  useEffect(() => {
    if (!hostRef.current) return;
    const state = EditorState.create({
      doc: code,
      extensions: [
        lineNumbers(),
        history(),
        indentOnInput(),
        drawSelection(),
        highlightActiveLine(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        languageCompartment.current.of(getKnowledgeCodeLanguageExtension(language)),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) callbacksRef.current.onChange(update.state.doc.toString());
        }),
        EditorView.domEventHandlers({ focus: () => callbacksRef.current.onFocus() }),
      ],
    });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== code) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code } });
    }
  }, [code]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: languageCompartment.current.reconfigure(getKnowledgeCodeLanguageExtension(language)),
    });
  }, [language]);

  return (
    <div
      ref={hostRef}
      className="knowledge-tldraw-code-editor"
      aria-label="Code content"
      onPointerDown={onPointerDown}
      onKeyDown={(event) => event.stopPropagation()}
    />
  );
}

export const knowledgeShapeUtils = [
  KnowledgeMarkdownShapeUtil,
  KnowledgeCodeShapeUtil,
  KnowledgeRichTextShapeUtil,
  KnowledgeFlowchartShapeUtil,
  KnowledgeDiagramShapeUtil,
  KnowledgePageShapeUtil,
  KnowledgeTodoShapeUtil,
  KnowledgeAssetShapeUtil,
] as const;
