export interface KnowledgeCanvasTool {
  id: string;
  label: string;
  description: string;
  glyph: string;
  previewKind: string;
  type: string;
  props: Record<string, unknown>;
}

export interface KnowledgeCanvasToolGroup {
  id: string;
  label: string;
  description: string;
  tools: readonly KnowledgeCanvasTool[];
}

const contentTools: readonly KnowledgeCanvasTool[] = [
  {
    id: 'markdown',
    label: 'Markdown',
    description: '插入可预览的 Markdown 内容块',
    glyph: 'M',
    previewKind: 'markdown',
    type: 'knowledge-markdown',
    props: { title: 'Markdown', markdown: '# Markdown', w: 360, h: 240 },
  },
  {
    id: 'code',
    label: '代码块',
    description: '插入支持语法高亮的代码编辑器',
    glyph: '</>',
    previewKind: 'code',
    type: 'knowledge-code',
    props: { title: '代码块', code: '', language: 'javascript', w: 440, h: 260 },
  },
  {
    id: 'rich-text',
    label: '富文本',
    description: '插入支持格式工具栏的富文本内容块',
    glyph: 'T',
    previewKind: 'rich-text',
    type: 'knowledge-rich-text',
    props: { title: '富文本', w: 420, h: 260 },
  },
  {
    id: 'page',
    label: '页面卡片',
    description: '引用一个知识页面',
    glyph: 'P',
    previewKind: 'page',
    type: 'knowledge-page-card',
    props: { title: '知识页面', pageId: '', w: 260, h: 110 },
  },
  {
    id: 'todo',
    label: 'Todo 卡片',
    description: '插入一个 Todo 引用卡片',
    glyph: 'T',
    previewKind: 'todo',
    type: 'knowledge-todo-card',
    props: { title: 'Todo', todoId: '', w: 260, h: 100 },
  },
  {
    id: 'asset',
    label: '附件卡片',
    description: '插入图片或附件引用卡片',
    glyph: 'A',
    previewKind: 'asset',
    type: 'knowledge-asset-card',
    props: { title: '附件', assetId: '', mimeType: '', w: 280, h: 100 },
  },
];

const flowchartTools: readonly KnowledgeCanvasTool[] = [
  {
    id: 'terminator',
    label: '开始/结束',
    description: '流程的开始或结束节点',
    glyph: '○',
    previewKind: 'terminator',
    type: 'knowledge-flowchart',
    props: { kind: 'terminator', label: '开始/结束', w: 180, h: 72 },
  },
  {
    id: 'process',
    label: '处理',
    description: '表示一个处理步骤',
    glyph: '□',
    previewKind: 'process',
    type: 'knowledge-flowchart',
    props: { kind: 'process', label: '处理', w: 180, h: 90 },
  },
  {
    id: 'decision',
    label: '判断',
    description: '表示条件分支判断',
    glyph: '◇',
    previewKind: 'decision',
    type: 'knowledge-flowchart',
    props: { kind: 'decision', label: '判断', w: 150, h: 100 },
  },
  {
    id: 'input-output',
    label: '输入/输出',
    description: '表示数据输入或输出',
    glyph: '▱',
    previewKind: 'input-output',
    type: 'knowledge-flowchart',
    props: { kind: 'input-output', label: '输入/输出', w: 180, h: 84 },
  },
  {
    id: 'document',
    label: '文档',
    description: '表示文档或资料节点',
    glyph: '▤',
    previewKind: 'document',
    type: 'knowledge-flowchart',
    props: { kind: 'document', label: '文档', w: 180, h: 100 },
  },
  {
    id: 'database',
    label: '数据库',
    description: '表示数据库或数据存储',
    glyph: '◎',
    previewKind: 'database',
    type: 'knowledge-flowchart',
    props: { kind: 'database', label: '数据库', w: 150, h: 100 },
  },
  {
    id: 'subprocess',
    label: '子流程',
    description: '表示一个可复用的子流程',
    glyph: '▣',
    previewKind: 'subprocess',
    type: 'knowledge-flowchart',
    props: { kind: 'subprocess', label: '子流程', w: 180, h: 90 },
  },
];

type DiagramToolDefinition = {
  id: string;
  label: string;
  description: string;
  glyph: string;
  kind: string;
  w: number;
  h: number;
};

function createDiagramTools(definitions: DiagramToolDefinition[]): KnowledgeCanvasTool[] {
  return definitions.map((item) => ({
    id: item.id,
    label: item.label,
    description: item.description,
    glyph: item.glyph,
    previewKind: item.kind,
    type: 'knowledge-diagram',
    props: { kind: item.kind, label: item.label, w: item.w, h: item.h },
  }));
}

const umlNodeTools = createDiagramTools([
  {
    id: 'uml-class',
    label: '类',
    description: 'UML 类，包含名称、属性和操作分区',
    glyph: 'C',
    kind: 'uml-class',
    w: 220,
    h: 170,
  },
  {
    id: 'uml-interface',
    label: '接口',
    description: 'UML 接口定义',
    glyph: 'I',
    kind: 'uml-interface',
    w: 220,
    h: 150,
  },
  {
    id: 'uml-abstract-class',
    label: '抽象类',
    description: 'UML 抽象类',
    glyph: 'A',
    kind: 'uml-abstract-class',
    w: 220,
    h: 160,
  },
  {
    id: 'uml-actor',
    label: '参与者',
    description: '用例图参与者',
    glyph: 'U',
    kind: 'uml-actor',
    w: 110,
    h: 150,
  },
  {
    id: 'uml-use-case',
    label: '用例',
    description: 'UML 用例椭圆',
    glyph: 'O',
    kind: 'uml-use-case',
    w: 170,
    h: 90,
  },
  {
    id: 'uml-package',
    label: '包',
    description: 'UML 包或模块',
    glyph: 'P',
    kind: 'uml-package',
    w: 190,
    h: 130,
  },
  {
    id: 'uml-note',
    label: '注释',
    description: 'UML 注释便签',
    glyph: 'N',
    kind: 'uml-note',
    w: 180,
    h: 110,
  },
  {
    id: 'uml-component',
    label: '组件',
    description: 'UML 组件',
    glyph: 'C',
    kind: 'uml-component',
    w: 180,
    h: 120,
  },
  {
    id: 'uml-node',
    label: '部署节点',
    description: 'UML 部署图节点',
    glyph: 'D',
    kind: 'uml-node',
    w: 200,
    h: 140,
  },
  {
    id: 'uml-state',
    label: '状态',
    description: 'UML 状态节点',
    glyph: 'S',
    kind: 'uml-state',
    w: 170,
    h: 90,
  },
  {
    id: 'uml-initial',
    label: '初始状态',
    description: 'UML 初始状态',
    glyph: '●',
    kind: 'uml-initial',
    w: 64,
    h: 64,
  },
  {
    id: 'uml-final',
    label: '终止状态',
    description: 'UML 终止状态',
    glyph: '◎',
    kind: 'uml-final',
    w: 64,
    h: 64,
  },
]);

const umlRelationshipTools: KnowledgeCanvasTool[] = [
  {
    id: 'uml-association',
    label: '关联',
    description: 'UML 实线关联',
    glyph: '→',
    previewKind: 'arrow',
    type: 'arrow',
    props: { arrowheadStart: 'none', arrowheadEnd: 'none', dash: 'solid' },
  },
  {
    id: 'uml-dependency',
    label: '依赖',
    description: 'UML 虚线依赖关系',
    glyph: '⇢',
    previewKind: 'arrow-dashed',
    type: 'arrow',
    props: { arrowheadStart: 'none', arrowheadEnd: 'arrow', dash: 'dashed' },
  },
  {
    id: 'uml-inheritance',
    label: '继承',
    description: 'UML 泛化或继承关系',
    glyph: '△',
    previewKind: 'arrow-triangle',
    type: 'arrow',
    props: { arrowheadStart: 'none', arrowheadEnd: 'triangle', dash: 'solid' },
  },
  {
    id: 'uml-realization',
    label: '实现',
    description: 'UML 接口实现关系',
    glyph: '⇢',
    previewKind: 'arrow-triangle-dashed',
    type: 'arrow',
    props: { arrowheadStart: 'none', arrowheadEnd: 'triangle', dash: 'dashed' },
  },
  {
    id: 'uml-composition',
    label: '组合',
    description: 'UML 强组合关系',
    glyph: '◆',
    previewKind: 'arrow-diamond',
    type: 'arrow',
    props: { arrowheadStart: 'none', arrowheadEnd: 'diamond', dash: 'solid' },
  },
];

const umlTools = [...umlNodeTools, ...umlRelationshipTools];

const networkTools = createDiagramTools([
  {
    id: 'network-client',
    label: '客户端',
    description: '桌面或移动客户端',
    glyph: 'C',
    kind: 'network-client',
    w: 150,
    h: 100,
  },
  {
    id: 'network-server',
    label: '服务器',
    description: '应用或物理服务器',
    glyph: 'S',
    kind: 'network-server',
    w: 150,
    h: 120,
  },
  {
    id: 'network-database',
    label: '数据库',
    description: '网络数据库服务',
    glyph: 'D',
    kind: 'network-database',
    w: 150,
    h: 110,
  },
  {
    id: 'network-router',
    label: '路由器',
    description: '网络路由设备',
    glyph: 'R',
    kind: 'network-router',
    w: 150,
    h: 90,
  },
  {
    id: 'network-switch',
    label: '交换机',
    description: '二层或三层交换机',
    glyph: 'SW',
    kind: 'network-switch',
    w: 170,
    h: 90,
  },
  {
    id: 'network-firewall',
    label: '防火墙',
    description: '网络安全边界设备',
    glyph: 'FW',
    kind: 'network-firewall',
    w: 150,
    h: 100,
  },
  {
    id: 'network-cloud',
    label: '云服务',
    description: '公有云或云服务边界',
    glyph: '☁',
    kind: 'network-cloud',
    w: 170,
    h: 110,
  },
  {
    id: 'network-internet',
    label: '互联网',
    description: '外部互联网',
    glyph: 'WWW',
    kind: 'network-internet',
    w: 170,
    h: 110,
  },
  {
    id: 'network-wireless',
    label: '无线接入点',
    description: 'Wi-Fi 无线接入点',
    glyph: 'AP',
    kind: 'network-wireless',
    w: 150,
    h: 100,
  },
  {
    id: 'network-load-balancer',
    label: '负载均衡',
    description: '流量分发与负载均衡',
    glyph: 'LB',
    kind: 'network-load-balancer',
    w: 170,
    h: 100,
  },
  {
    id: 'network-container',
    label: '容器',
    description: '容器化服务实例',
    glyph: 'K8s',
    kind: 'network-container',
    w: 160,
    h: 110,
  },
  {
    id: 'network-storage',
    label: '存储',
    description: '网络存储或文件服务',
    glyph: 'NAS',
    kind: 'network-storage',
    w: 160,
    h: 110,
  },
]);

const basicTools: readonly KnowledgeCanvasTool[] = [
  {
    id: 'rectangle',
    label: '矩形',
    description: '插入一个基础矩形',
    glyph: '□',
    previewKind: 'rectangle',
    type: 'geo',
    props: { geo: 'rectangle', w: 220, h: 120 },
  },
  {
    id: 'ellipse',
    label: '椭圆',
    description: '插入一个基础椭圆',
    glyph: '○',
    previewKind: 'ellipse',
    type: 'geo',
    props: { geo: 'ellipse', w: 220, h: 120 },
  },
  {
    id: 'diamond',
    label: '菱形',
    description: '插入一个基础菱形',
    glyph: '◇',
    previewKind: 'diamond',
    type: 'geo',
    props: { geo: 'diamond', w: 180, h: 120 },
  },
  {
    id: 'arrow',
    label: '连接箭头',
    description: '插入一条可编辑连接箭头',
    glyph: '→',
    previewKind: 'arrow',
    type: 'arrow',
    props: {},
  },
  {
    id: 'triangle',
    label: '三角形',
    description: '插入三角形',
    glyph: '△',
    previewKind: 'triangle',
    type: 'geo',
    props: { geo: 'triangle', w: 180, h: 140 },
  },
  {
    id: 'hexagon',
    label: '六边形',
    description: '插入六边形',
    glyph: '⬡',
    previewKind: 'hexagon',
    type: 'geo',
    props: { geo: 'hexagon', w: 180, h: 140 },
  },
  {
    id: 'pentagon',
    label: '五边形',
    description: '插入五边形',
    glyph: '⬠',
    previewKind: 'pentagon',
    type: 'geo',
    props: { geo: 'pentagon', w: 180, h: 140 },
  },
  {
    id: 'star',
    label: '星形',
    description: '插入星形',
    glyph: '☆',
    previewKind: 'star',
    type: 'geo',
    props: { geo: 'star', w: 160, h: 150 },
  },
  {
    id: 'cloud',
    label: '云形',
    description: '插入云形',
    glyph: '☁',
    previewKind: 'cloud',
    type: 'geo',
    props: { geo: 'cloud', w: 200, h: 130 },
  },
  {
    id: 'trapezoid',
    label: '梯形',
    description: '插入梯形',
    glyph: '⏢',
    previewKind: 'trapezoid',
    type: 'geo',
    props: { geo: 'trapezoid', w: 200, h: 130 },
  },
  {
    id: 'parallelogram',
    label: '平行四边形',
    description: '插入平行四边形',
    glyph: '▱',
    previewKind: 'parallelogram',
    type: 'geo',
    props: { geo: 'rhombus', w: 200, h: 130 },
  },
  {
    id: 'cylinder',
    label: '圆柱体',
    description: '插入圆柱体',
    glyph: '▤',
    previewKind: 'cylinder',
    type: 'knowledge-diagram',
    props: { kind: 'cylinder', label: '圆柱体', w: 170, h: 150 },
  },
  {
    id: 'line',
    label: '直线',
    description: '插入可编辑直线',
    glyph: '—',
    previewKind: 'line',
    type: 'line',
    props: {},
  },
];

export const KNOWLEDGE_CANVAS_TOOL_GROUPS: readonly KnowledgeCanvasToolGroup[] = [
  {
    id: 'content',
    label: '内容块',
    description: '知识内容与引用',
    tools: contentTools,
  },
  {
    id: 'flowchart',
    label: '流程图',
    description: '常用流程图节点',
    tools: flowchartTools,
  },
  { id: 'uml', label: 'UML', description: '类图、用例图、状态图和部署图', tools: umlTools },
  { id: 'network', label: '网络拓扑', description: '网络设备与基础设施节点', tools: networkTools },
  {
    id: 'basic',
    label: '基础图形',
    description: '通用几何图形和连接',
    tools: basicTools,
  },
];

export const KNOWLEDGE_CANVAS_LAYOUT_ACTIONS = [
  { id: 'align-left', label: '左对齐', description: '按左边缘对齐', kind: 'align', value: 'left' },
  {
    id: 'align-center-x',
    label: '水平居中',
    description: '按水平中心线对齐',
    kind: 'align',
    value: 'center-x',
  },
  {
    id: 'align-right',
    label: '右对齐',
    description: '按右边缘对齐',
    kind: 'align',
    value: 'right',
  },
  { id: 'align-top', label: '顶对齐', description: '按顶部边缘对齐', kind: 'align', value: 'top' },
  {
    id: 'align-center-y',
    label: '垂直居中',
    description: '按垂直中心线对齐',
    kind: 'align',
    value: 'center-y',
  },
  {
    id: 'align-bottom',
    label: '底对齐',
    description: '按底部边缘对齐',
    kind: 'align',
    value: 'bottom',
  },
  {
    id: 'distribute-horizontal',
    label: '横向分布',
    description: '让选中元素横向间距一致',
    kind: 'distribute',
    value: 'horizontal',
  },
  {
    id: 'distribute-vertical',
    label: '纵向分布',
    description: '让选中元素纵向间距一致',
    kind: 'distribute',
    value: 'vertical',
  },
] as const;

export function getKnowledgeCanvasLayoutActionDisabled(actionId: string, selectionCount: number) {
  return selectionCount < (actionId.startsWith('distribute-') ? 3 : 2);
}
