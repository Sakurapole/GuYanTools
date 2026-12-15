export type ComponentVersion = 'web-component' | 'vue' | 'react';

export type PreviewLayout = 'compact' | 'form' | 'panel' | 'wide' | 'menu' | 'scroll' | 'overlay';

export type OverlayStateProp = 'open' | 'visible' | 'modelValue';

export interface DemoNode {
  tag: string;
  text?: string;
  slot?: string;
  props?: Record<string, unknown>;
  children?: DemoNode[];
}

export interface ComponentDemo {
  props: Record<string, unknown>;
  children?: DemoNode[];
  stateToggle?: OverlayStateProp;
  stateLabel?: { open: string; close: string };
  layout?: PreviewLayout;
}

export interface ComponentCatalogEntry {
  tag: `gt-${string}`;
  name: string;
  group: (typeof COMPONENT_GROUPS)[number]['id'];
  summary: string;
  demo: ComponentDemo;
}

export const COMPONENT_GROUPS = [
  { id: 'actions', label: '操作与反馈' },
  { id: 'forms', label: '表单与选择' },
  { id: 'layout', label: '布局与容器' },
  { id: 'structured', label: '结构与工具' },
  { id: 'overlays', label: '浮层与菜单' },
] as const;

const node = (
  tag: string,
  text?: string,
  slot?: string,
  props?: Record<string, unknown>,
  children?: DemoNode[]
): DemoNode => ({ tag, text, slot, props, children });

export const COMPONENT_CATALOG: ComponentCatalogEntry[] = [
  {
    tag: 'gt-button',
    name: 'Button',
    group: 'actions',
    summary: '用于提交、确认和触发常规操作，支持主次、幽灵和危险变体。',
    demo: {
      props: { variant: 'primary', size: 'md', disabled: false, block: false },
      children: [node('span', '保存更改')],
      layout: 'compact',
    },
  },
  {
    tag: 'gt-icon-button',
    name: 'Icon Button',
    group: 'actions',
    summary: '带有可访问名称的图标操作按钮，支持方形与圆形外观。',
    demo: {
      props: {
        variant: 'secondary',
        size: 'md',
        shape: 'square',
        label: '添加项目',
        title: '添加项目',
        disabled: false,
      },
      children: [node('span', '+')],
      layout: 'compact',
    },
  },
  {
    tag: 'gt-card',
    name: 'Card',
    group: 'actions',
    summary: '使用 header、default、footer 插槽组织结构化信息面板。',
    demo: {
      props: {
        variant: 'default',
        padding: 'md',
        radius: 'md',
        bordered: true,
        hoverable: false,
      },
      children: [
        node('strong', '工作区连接状态', 'header'),
        node('span', '所有本地配置与同步状态已保存在当前工作区。'),
        node('small', '刚刚更新', 'footer'),
      ],
      layout: 'panel',
    },
  },
  {
    tag: 'gt-field',
    name: 'Field',
    group: 'actions',
    summary: '为表单控件提供统一的标签、必填标记、提示文案与错误反馈。',
    demo: {
      props: {
        label: '工作区名称',
        required: true,
        hint: '将显示在窗口顶部标题栏与配置文件列表中。',
      },
      children: [
        node('gt-input', undefined, undefined, {
          value: 'Default Workspace',
          placeholder: '输入名称',
        }),
      ],
      layout: 'form',
    },
  },
  {
    tag: 'gt-empty-state',
    name: 'Empty State',
    group: 'actions',
    summary: '呈现空数据状态、说明文案与引导性后续操作。',
    demo: {
      props: {
        title: '暂无配置项',
        description: '创建一个新的预设，或从现有工作区导入配置。',
      },
      children: [node('gt-button', '新建配置', 'actions', { variant: 'primary', size: 'sm' })],
      layout: 'panel',
    },
  },
  {
    tag: 'gt-state-card',
    name: 'State Card',
    group: 'actions',
    summary: '以统一状态卡片样式展示加载、空状态、成功或错误信息。',
    demo: {
      props: {
        state: 'loading',
        title: '正在恢复工作区',
        description: '正在读取已保存的窗口布局与扩展状态。',
      },
      layout: 'panel',
    },
  },
  {
    tag: 'gt-input',
    name: 'Input',
    group: 'forms',
    summary: '单行输入控件，支持受控 value、尺寸变体、前后缀插槽与实时事件。',
    demo: {
      props: {
        value: 'Lucid Workbench',
        placeholder: '输入内容',
        size: 'md',
        disabled: false,
      },
      layout: 'form',
    },
  },
  {
    tag: 'gt-textarea',
    name: 'Textarea',
    group: 'forms',
    summary: '多行文本输入控件，支持行数控制与尺寸调整策略。',
    demo: {
      props: {
        value: '记录工作区说明、命令行参数或长段备注内容。',
        rows: 4,
        resize: 'vertical',
        disabled: false,
      },
      layout: 'form',
    },
  },
  {
    tag: 'gt-checkbox',
    name: 'Checkbox',
    group: 'forms',
    summary: '复选状态控件，通过 gt-change 事件读取最新的 checked 状态。',
    demo: {
      props: { checked: true, label: '启用桌面通知提醒', size: 'md', disabled: false },
      layout: 'compact',
    },
  },
  {
    tag: 'gt-radio',
    name: 'Radio',
    group: 'forms',
    summary: '用于互斥选项的单选控件，支持键盘切换与无障碍状态。',
    demo: {
      props: { checked: true, value: 'standard', name: 'mode', disabled: false },
      children: [node('span', '标准工作台模式')],
      layout: 'compact',
    },
  },
  {
    tag: 'gt-switch',
    name: 'Switch',
    group: 'forms',
    summary: '布尔开关控件，支持键盘操作、紧凑尺寸与受控 checked 状态。',
    demo: {
      props: { checked: true, size: 'md', disabled: false, ariaLabel: '自动同步' },
      layout: 'compact',
    },
  },
  {
    tag: 'gt-tabs',
    name: 'Tabs',
    group: 'forms',
    summary: '在一组标签间切换当前 value，支持线条指示器与分段胶囊样式。',
    demo: {
      props: {
        value: 'overview',
        variant: 'segmented',
        size: 'sm',
        stretch: false,
        items: [
          { value: 'overview', label: '概览' },
          { value: 'activity', label: '动态' },
          { value: 'settings', label: '配置' },
          { value: 'disabled', label: '不可用', disabled: true },
        ],
      },
      layout: 'panel',
    },
  },
  {
    tag: 'gt-select',
    name: 'Select',
    group: 'forms',
    summary: '下拉选择器，使用 body 级浮层定位，支持对象数组 options 与禁用项。',
    demo: {
      props: {
        value: 'standard',
        size: 'md',
        disabled: false,
        placeholder: '选择显示密度',
        options: [
          { value: 'standard', label: 'Standard（标准）' },
          { value: 'compact', label: 'Compact（紧凑）' },
          { value: 'comfortable', label: 'Comfortable（宽松）' },
          { value: 'disabled', label: 'Disabled（不可用）', disabled: true },
        ],
      },
      layout: 'form',
    },
  },
  {
    tag: 'gt-range',
    name: 'Range',
    group: 'forms',
    summary: '基础范围滑块，支持 min、max、step 与实时数值变化。',
    demo: {
      props: { value: 42, min: 0, max: 100, step: 2, disabled: false, ariaLabel: '音量' },
      layout: 'form',
    },
  },
  {
    tag: 'gt-slider-field',
    name: 'Slider Field',
    group: 'forms',
    summary: '自带标签、当前数值与单位展示的组合范围滑块字段。',
    demo: {
      props: {
        value: 42,
        min: 0,
        max: 100,
        step: 5,
        label: '透明度',
        unit: '%',
        disabled: false,
      },
      layout: 'form',
    },
  },
  {
    tag: 'gt-color-picker',
    name: 'Color Picker',
    group: 'forms',
    summary: '颜色选择器，支持预设色板、HEX 输入与透明色选项。',
    demo: {
      props: {
        value: '#66ccff',
        label: '主题强调色',
        swatches: ['#66ccff', '#059669', '#d97706', '#dc2626', '#64748b'],
        allowTransparent: true,
        showInput: true,
        size: 'sm',
      },
      layout: 'form',
    },
  },
  {
    tag: 'gt-file-input',
    name: 'File Input',
    group: 'forms',
    summary: '文件选择控件，选择文件后通过 gt-change 读取变更事件。',
    demo: {
      props: { accept: '.json,.yaml,.toml', multiple: false, disabled: false },
      layout: 'form',
    },
  },
  {
    tag: 'gt-suggest-input',
    name: 'Suggest Input',
    group: 'forms',
    summary: '带自动补全建议列表的输入框，支持键入过滤与快速点选。',
    demo: {
      props: {
        value: '',
        suggestions: ['首页工作台', '插件平台', '终端会话', '文件传输', '应用设置'],
        placeholder: '输入关键字查看建议项',
      },
      layout: 'form',
    },
  },
  {
    tag: 'gt-font-picker',
    name: 'Font Picker',
    group: 'forms',
    summary: '从 options 提供的字体选项中选择并预览界面或代码字体。',
    demo: {
      props: {
        value: 'Geist Mono Variable',
        options: [
          { value: 'Geist Mono Variable', label: 'Geist Mono Variable' },
          { value: 'Cascadia Mono', label: 'Cascadia Mono' },
          { value: 'Consolas', label: 'Consolas' },
          { value: 'Segoe UI', label: 'Segoe UI' },
        ],
      },
      layout: 'form',
    },
  },
  {
    tag: 'gt-date-picker',
    name: 'Date Picker',
    group: 'forms',
    summary: '日期选择器，使用 YYYY-MM-DD 格式字符串与 body 级弹出日历。',
    demo: {
      props: { value: '2026-12-15', size: 'md', clearable: true, disabled: false },
      layout: 'form',
    },
  },
  {
    tag: 'gt-time-picker',
    name: 'Time Picker',
    group: 'forms',
    summary: '时间选择器，支持自定义分钟步进与清空操作。',
    demo: {
      props: { value: '09:30', size: 'md', minuteStep: 5, clearable: true, disabled: false },
      layout: 'form',
    },
  },
  {
    tag: 'gt-date-time-picker',
    name: 'Date Time Picker',
    group: 'forms',
    summary: '日期时间组合选择器，支持 datetime / date / time 三种模式。',
    demo: {
      props: {
        value: '2026-12-15T09:30',
        mode: 'datetime',
        size: 'md',
        minuteStep: 5,
        clearable: true,
        disabled: false,
      },
      layout: 'form',
    },
  },
  {
    tag: 'gt-panel-header',
    name: 'Panel Header',
    group: 'layout',
    summary: '面板顶部标题、副标题说明与右侧 actions 插槽的标准化布局。',
    demo: {
      props: { heading: '本地工作区文件', subtitle: '共 18 个配置与同步目录' },
      children: [node('gt-button', '新建目录', 'actions', { variant: 'secondary', size: 'sm' })],
      layout: 'panel',
    },
  },
  {
    tag: 'gt-toolbar',
    name: 'Toolbar',
    group: 'layout',
    summary: '支持 leading、default、trailing 插槽与紧凑密度的工作台工具栏。',
    demo: {
      props: { density: 'compact', wrap: true },
      children: [
        node('gt-button', '新建会话', 'leading', { variant: 'primary', size: 'sm' }),
        node('gt-button', '筛选', 'leading', { variant: 'ghost', size: 'sm' }),
        node('gt-button', '刷新列表', 'trailing', { variant: 'secondary', size: 'sm' }),
      ],
      layout: 'wide',
    },
  },
  {
    tag: 'gt-setting-row',
    name: 'Setting Row',
    group: 'layout',
    summary: '设置项标准行布局，包含标题、辅助提示、当前值与右侧 control 插槽。',
    demo: {
      props: {
        label: '自动同步工作区配置',
        hint: '应用启动及配置修改后自动与远端仓库保持同步',
        value: '已启用',
      },
      children: [
        node('gt-switch', undefined, 'control', { checked: true, ariaLabel: '自动同步工作区配置' }),
      ],
      layout: 'panel',
    },
  },
  {
    tag: 'gt-scrollbar',
    name: 'Scrollbar',
    group: 'layout',
    summary: '为溢出内容区域提供可定制尺寸、悬停显隐与拖拽滑块的自定义滚动条。',
    demo: {
      props: { x: false, y: true, showOnHover: false, alwaysVisible: true, size: 6 },
      children: [
        node('div', undefined, undefined, undefined, [
          node('p', '01 · 自定义滚动条容器示例 — 向下滚动查看全部条目'),
          node('p', '02 · 支持悬停显示、常驻显示与拖拽滑块定位'),
          node('p', '03 · 适配明暗主题变量，不占用内容布局宽度'),
          node('p', '04 · 支持横向与纵向双轴滚动，贴合桌面端手感'),
          node('p', '05 · 适用于侧边导航、代码预览与长表格区域'),
          node('p', '06 · 支持键盘与滚轮交互，遵循减少动效偏好'),
          node('p', '07 · 滚动到底部可观察滑块比例与边界回弹'),
        ]),
      ],
      layout: 'scroll',
    },
  },
  {
    tag: 'gt-tag-chip',
    name: 'Tag Chip',
    group: 'structured',
    summary: '用于状态、分类或筛选条件的小型标签，支持自定义色值与移除事件。',
    demo: {
      props: { label: '已连接', color: '#059669', subtle: false, removable: true },
      layout: 'compact',
    },
  },
  {
    tag: 'gt-link',
    name: 'Link',
    group: 'structured',
    summary: '统一风格的外链或跳转链接元素，封装 href、target 与 rel 属性。',
    demo: {
      props: { href: 'https://example.com', target: '_blank', rel: 'noreferrer' },
      children: [node('span', '查看组件设计规范')],
      layout: 'compact',
    },
  },
  {
    tag: 'gt-file-icon',
    name: 'File Icon',
    group: 'structured',
    summary: '根据文件名或扩展名自动匹配并渲染对应的文件类型图标。',
    demo: {
      props: { name: 'settings.json' },
      layout: 'compact',
    },
  },
  {
    tag: 'gt-tree',
    name: 'Tree',
    group: 'structured',
    summary: '支持节点展开、选中、拖放与键盘导航的层级目录树。',
    demo: {
      props: {
        nodes: [
          {
            id: 'root',
            label: 'GuYanTools Workspace',
            kind: 'folder',
            children: [
              { id: 'config', label: 'workspace.config.json', kind: 'file' },
              {
                id: 'plugins',
                label: 'plugins',
                kind: 'folder',
                children: [{ id: 'manifest', label: 'plugin.json', kind: 'file' }],
              },
            ],
          },
        ],
        expandedIds: ['root', 'plugins'],
      },
      layout: 'panel',
    },
  },
  {
    tag: 'gt-tree-node-item',
    name: 'Tree Node Item',
    group: 'structured',
    summary: '单个树节点渲染单元，供树结构递归组合与节点交互使用。',
    demo: {
      props: {
        node: {
          id: 'root',
          label: 'Workspace',
          kind: 'folder',
          children: [{ id: 'child', label: 'settings.json', kind: 'file' }],
        },
        expandedIds: ['root'],
      },
      layout: 'panel',
    },
  },
  {
    tag: 'gt-transfer-box',
    name: 'Transfer Box',
    group: 'structured',
    summary: '在来源与目标双列表间批量勾选、锁定与移动条目。',
    demo: {
      props: {
        items: [
          { key: 'terminal', label: '终端快捷入口' },
          { key: 'ftp', label: '文件传输（已锁定）', locked: true },
          { key: 'knowledge', label: '知识库检索' },
          { key: 'legacy', label: '旧版工具（已禁用）', disabled: true },
        ],
        modelValue: ['ftp'],
      },
      layout: 'wide',
    },
  },
  {
    tag: 'gt-tooltip',
    name: 'Tooltip',
    group: 'overlays',
    summary: '为触发目标提供轻量说明浮层，支持悬停、聚焦与受控 open 状态。',
    demo: {
      props: { content: '保存当前工作区配置 (Ctrl + S)', open: false },
      children: [node('gt-button', '悬停或聚焦查看提示', undefined, { variant: 'secondary', size: 'sm' })],
      stateToggle: 'open',
      stateLabel: { open: '常驻显示提示', close: '隐藏提示' },
      layout: 'compact',
    },
  },
  {
    tag: 'gt-dialog',
    name: 'Dialog',
    group: 'overlays',
    summary: '模态对话框，支持 body 级传送、焦点陷阱以及 header / default / footer 插槽。',
    demo: {
      props: { open: false, ariaLabel: '工作区设置对话框' },
      children: [
        node('strong', '工作区设置', 'header'),
        node('p', '对话框已通过 body 级浮层呈现，支持按 Esc 或点击遮罩关闭。'),
        node('gt-button', '关闭对话框', 'footer', { variant: 'primary', size: 'sm' }),
      ],
      stateToggle: 'open',
      stateLabel: { open: '打开对话框示例', close: '关闭对话框' },
      layout: 'overlay',
    },
  },
  {
    tag: 'gt-drawer',
    name: 'Drawer',
    group: 'overlays',
    summary: '侧边抽屉面板，支持弹出方向、标题栏与底部操作区插槽。',
    demo: {
      props: { open: false, position: 'right', ariaLabel: '组件详情抽屉' },
      children: [
        node('strong', '扩展详情', 'header'),
        node('p', '抽屉适合承载辅助配置与渐进披露内容，避免打断当前上下文。'),
        node('gt-button', '完成', 'footer', { variant: 'primary', size: 'sm' }),
      ],
      stateToggle: 'open',
      stateLabel: { open: '打开抽屉示例', close: '关闭抽屉' },
      layout: 'overlay',
    },
  },
  {
    tag: 'gt-menu',
    name: 'Menu',
    group: 'overlays',
    summary: '定位到指定坐标的右键/浮动上下文菜单，支持边缘自动防裁切。',
    demo: {
      props: { visible: false, x: 24, y: 24 },
      children: [
        node('gt-menu-item', '打开所在目录'),
        node('gt-menu-item', '复制路径'),
        node('gt-menu-divider'),
        node('gt-menu-item', '移除条目', undefined, { disabled: true }),
      ],
      stateToggle: 'visible',
      stateLabel: { open: '展开菜单示例', close: '收起菜单' },
      layout: 'overlay',
    },
  },
  {
    tag: 'gt-menu-item',
    name: 'Menu Item',
    group: 'overlays',
    summary: '上下文菜单中的单个可执行条目，支持禁用态与危险样式。',
    demo: {
      props: { disabled: false },
      children: [node('span', '在终端中打开')],
      layout: 'menu',
    },
  },
  {
    tag: 'gt-menu-divider',
    name: 'Menu Divider',
    group: 'overlays',
    summary: '用于分隔浮动菜单中不同语义的操作分组。',
    demo: {
      props: {},
      layout: 'menu',
    },
  },
  {
    tag: 'gt-disclosure',
    name: 'Disclosure',
    group: 'overlays',
    summary: '可平滑展开和收起的渐进披露内容区块。',
    demo: {
      props: { open: false, heading: '高级连接参数' },
      children: [node('span', '可在此配置连接超时、重试间隔与代理转发规则。')],
      layout: 'panel',
    },
  },
  {
    tag: 'gt-popup-surface',
    name: 'Popup Surface',
    group: 'overlays',
    summary: '底层浮层表面容器，支持 dialog / drawer / floating 变体与多方向定位。',
    demo: {
      props: {
        modelValue: false,
        variant: 'dialog',
        placement: 'center',
        width: '360px',
        ariaLabel: '示例浮层容器',
      },
      children: [
        node('div', '通用浮层容器已打开。按 Esc 或点击外部遮罩即可关闭。'),
      ],
      stateToggle: 'modelValue',
      stateLabel: { open: '打开浮层示例', close: '关闭浮层' },
      layout: 'overlay',
    },
  },
];

export function resolveCatalogEntry(componentId: unknown): ComponentCatalogEntry {
  const id = typeof componentId === 'string' ? componentId.trim() : '';
  if (!id) return COMPONENT_CATALOG[0];
  return (
    COMPONENT_CATALOG.find((entry) => entry.tag === id || entry.tag.slice(3) === id) ??
    COMPONENT_CATALOG[0]
  );
}

export function componentExportName(tag: string): string {
  return `Gt${tag
    .slice(3)
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')}`;
}

export function cloneDemoProps(entry: ComponentCatalogEntry): Record<string, unknown> {
  return structuredClone(entry.demo.props);
}
