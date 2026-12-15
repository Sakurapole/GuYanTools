export type ComponentVersion = 'web-component' | 'vue' | 'react';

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
  stateToggle?: 'open' | 'visible';
}

export interface ComponentCatalogEntry {
  tag: `gt-${string}`;
  name: string;
  group: string;
  summary: string;
  demo: ComponentDemo;
}

export const COMPONENT_GROUPS = [
  { id: 'actions', label: '操作与反馈' },
  { id: 'forms', label: '表单与选择' },
  { id: 'layout', label: '布局' },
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
    summary: '用于提交、确认和触发常规操作。',
    demo: {
      props: { variant: 'primary', size: 'md', disabled: false },
      children: [node('span', '保存更改')],
    },
  },
  {
    tag: 'gt-icon-button',
    name: 'Icon Button',
    group: 'actions',
    summary: '带有可访问名称的图标操作按钮。',
    demo: { props: { label: '添加项目', title: '添加项目' }, children: [node('span', '+')] },
  },
  {
    tag: 'gt-card',
    name: 'Card',
    group: 'actions',
    summary: '使用 header、default、footer 插槽组织内容。',
    demo: {
      props: { padding: 'md', radius: 'md' },
      children: [
        node('strong', '连接状态', 'header'),
        node('span', '已在本地保存。'),
        node('small', '刚刚', 'footer'),
      ],
    },
  },
  {
    tag: 'gt-field',
    name: 'Field',
    group: 'actions',
    summary: '为表单控件提供标签、必填状态与提示。',
    demo: {
      props: { label: '显示名称', required: true, hint: '用于当前工作区。' },
      children: [
        node('gt-input', undefined, undefined, { value: 'Workbench', placeholder: '输入名称' }),
      ],
    },
  },
  {
    tag: 'gt-empty-state',
    name: 'Empty State',
    group: 'actions',
    summary: '呈现空数据状态、说明文字和后续操作。',
    demo: {
      props: { title: '暂无组件', description: '选择组件开始浏览。' },
      children: [node('gt-button', '创建组件', 'actions', { size: 'sm' })],
    },
  },
  {
    tag: 'gt-state-card',
    name: 'State Card',
    group: 'actions',
    summary: '以统一状态样式展示加载、成功或错误信息。',
    demo: {
      props: { state: 'loading', title: '正在恢复工作区', description: '正在读取已保存的布局。' },
    },
  },
  {
    tag: 'gt-input',
    name: 'Input',
    group: 'forms',
    summary: '单行输入控件，支持受控 value 与变更事件。',
    demo: { props: { value: 'Workbench', placeholder: '输入内容' } },
  },
  {
    tag: 'gt-textarea',
    name: 'Textarea',
    group: 'forms',
    summary: '多行文本输入，支持行数与尺寸调整设置。',
    demo: { props: { value: '较长的备注内容', rows: 4, resize: 'vertical' } },
  },
  {
    tag: 'gt-checkbox',
    name: 'Checkbox',
    group: 'forms',
    summary: '复选状态控件，使用 gt-change 读取 checked。',
    demo: { props: { checked: true, label: '启用通知' } },
  },
  {
    tag: 'gt-radio',
    name: 'Radio',
    group: 'forms',
    summary: '用于互斥选项的单选控件。',
    demo: {
      props: { checked: true, value: 'standard', name: 'mode' },
      children: [node('span', 'Standard')],
    },
  },
  {
    tag: 'gt-switch',
    name: 'Switch',
    group: 'forms',
    summary: '布尔开关控件，支持键盘与 checked 状态。',
    demo: { props: { checked: true, ariaLabel: '自动同步' } },
  },
  {
    tag: 'gt-tabs',
    name: 'Tabs',
    group: 'forms',
    summary: '在一组可选标签间切换当前 value。',
    demo: {
      props: {
        value: 'overview',
        items: [
          { value: 'overview', label: '概览' },
          { value: 'activity', label: '动态' },
          { value: 'disabled', label: '不可用', disabled: true },
        ],
      },
    },
  },
  {
    tag: 'gt-select',
    name: 'Select',
    group: 'forms',
    summary: '下拉选择器，支持对象数组 options 与 gt-change。',
    demo: {
      props: {
        value: 'standard',
        placeholder: '选择模式',
        options: [
          { value: 'standard', label: 'Standard' },
          { value: 'compact', label: 'Compact' },
          { value: 'disabled', label: 'Disabled', disabled: true },
        ],
      },
    },
  },
  {
    tag: 'gt-range',
    name: 'Range',
    group: 'forms',
    summary: '基础范围滑块，支持 min、max、step 与 value。',
    demo: { props: { value: 42, min: 0, max: 100, step: 5, ariaLabel: '音量' } },
  },
  {
    tag: 'gt-slider-field',
    name: 'Slider Field',
    group: 'forms',
    summary: '带标签和单位的范围滑块字段。',
    demo: { props: { value: 42, min: 0, max: 100, step: 5, label: '音量', unit: '%' } },
  },
  {
    tag: 'gt-color-picker',
    name: 'Color Picker',
    group: 'forms',
    summary: '颜色选择器，支持色板与透明度选项。',
    demo: {
      props: {
        value: '#66ccff',
        label: '强调色',
        swatches: ['#66ccff', '#22c55e', '#f97316'],
        allowTransparent: true,
      },
    },
  },
  {
    tag: 'gt-file-input',
    name: 'File Input',
    group: 'forms',
    summary: '文件选择控件，选择后通过 gt-change 读取原生事件。',
    demo: { props: { accept: '.json', multiple: false } },
  },
  {
    tag: 'gt-suggest-input',
    name: 'Suggest Input',
    group: 'forms',
    summary: '输入并从建议项中选择值。',
    demo: { props: { value: '', suggestions: ['首页', '设置', '插件'], placeholder: '搜索页面' } },
  },
  {
    tag: 'gt-font-picker',
    name: 'Font Picker',
    group: 'forms',
    summary: '从 options 提供的字体选项中选择字体。',
    demo: {
      props: {
        value: 'Consolas',
        options: [
          { value: 'Consolas', label: 'Consolas' },
          { value: 'Inter', label: 'Inter' },
          { value: 'Segoe UI', label: 'Segoe UI' },
        ],
      },
    },
  },
  {
    tag: 'gt-date-picker',
    name: 'Date Picker',
    group: 'forms',
    summary: '日期选择器，value 使用 YYYY-MM-DD 字符串。',
    demo: { props: { value: '2026-11-14', clearable: true } },
  },
  {
    tag: 'gt-time-picker',
    name: 'Time Picker',
    group: 'forms',
    summary: '时间选择器，支持分钟步进设置。',
    demo: { props: { value: '09:30', minuteStep: 5 } },
  },
  {
    tag: 'gt-date-time-picker',
    name: 'Date Time Picker',
    group: 'forms',
    summary: '日期时间选择器，支持模式与分钟步进。',
    demo: { props: { value: '2026-11-14T09:30', mode: 'datetime', minuteStep: 5 } },
  },
  {
    tag: 'gt-panel-header',
    name: 'Panel Header',
    group: 'layout',
    summary: '面板标题、说明和 actions 插槽的组合。',
    demo: {
      props: { heading: '文件', subtitle: '本地工作区' },
      children: [node('gt-button', '添加', 'actions', { size: 'sm' })],
    },
  },
  {
    tag: 'gt-toolbar',
    name: 'Toolbar',
    group: 'layout',
    summary: '支持 leading、default、trailing 插槽的工具栏。',
    demo: {
      props: { density: 'compact', wrap: true },
      children: [
        node('gt-button', '新建', 'leading', { size: 'sm' }),
        node('gt-button', '刷新', 'trailing', { size: 'sm' }),
      ],
    },
  },
  {
    tag: 'gt-setting-row',
    name: 'Setting Row',
    group: 'layout',
    summary: '设置项标签、提示、值和 control 插槽布局。',
    demo: {
      props: { label: '自动同步', hint: '同步最近使用的配置', value: '已启用' },
      children: [node('gt-switch', undefined, 'control', { checked: true, ariaLabel: '自动同步' })],
    },
  },
  {
    tag: 'gt-scrollbar',
    name: 'Scrollbar',
    group: 'layout',
    summary: '为内容区域提供可配置的横向与纵向滚动条。',
    demo: {
      props: { x: false, y: true, showOnHover: false },
      children: [
        node('div', '滚动内容 · 向下滚动查看', undefined, undefined, [
          node('p', '本示例使用固定高度内容测试滚动。'),
          node('p', '第二行内容。'),
          node('p', '第三行内容。'),
          node('p', '第四行内容。'),
        ]),
      ],
    },
  },
  {
    tag: 'gt-tag-chip',
    name: 'Tag Chip',
    group: 'structured',
    summary: '用于状态或分类提示的小型标签。',
    demo: { props: { label: '已连接', color: '#10b981', removable: true } },
  },
  {
    tag: 'gt-link',
    name: 'Link',
    group: 'structured',
    summary: '封装 href、target 与 rel 的链接元素。',
    demo: {
      props: { href: 'https://example.com', target: '_blank', rel: 'noreferrer' },
      children: [node('span', '打开文档')],
    },
  },
  {
    tag: 'gt-file-icon',
    name: 'File Icon',
    group: 'structured',
    summary: '根据文件名扩展名显示相应文件类型图标。',
    demo: { props: { name: 'settings.json' } },
  },
  {
    tag: 'gt-tree',
    name: 'Tree',
    group: 'structured',
    summary: '支持节点展开、选中、拖放和键盘操作的树。',
    demo: {
      props: {
        nodes: [
          {
            id: 'root',
            label: 'Workspace',
            kind: 'folder',
            children: [{ id: 'child', label: 'Config file', kind: 'file' }],
          },
        ],
        expandedIds: ['root'],
      },
    },
  },
  {
    tag: 'gt-tree-node-item',
    name: 'Tree Node Item',
    group: 'structured',
    summary: '单个树节点，供树结构中递归渲染与交互。',
    demo: {
      props: {
        node: {
          id: 'root',
          label: 'Workspace',
          kind: 'folder',
          children: [{ id: 'child', label: 'Config file' }],
        },
        expandedIds: ['root'],
      },
    },
  },
  {
    tag: 'gt-transfer-box',
    name: 'Transfer Box',
    group: 'structured',
    summary: '在来源与目标列表间选择和移动条目。',
    demo: {
      props: {
        items: [
          { key: 'one', label: 'First' },
          { key: 'two', label: 'Pinned', locked: true },
          { key: 'three', label: 'Disabled', disabled: true },
        ],
        modelValue: ['two'],
      },
    },
  },
  {
    tag: 'gt-tooltip',
    name: 'Tooltip',
    group: 'overlays',
    summary: '为默认插槽目标提供说明性浮层。',
    demo: {
      props: { content: '这里是补充说明', open: false },
      children: [node('gt-button', '悬停或聚焦查看', undefined, { size: 'sm' })],
      stateToggle: 'open',
    },
  },
  {
    tag: 'gt-dialog',
    name: 'Dialog',
    group: 'overlays',
    summary: '模态对话框，支持 header、default、footer 插槽。',
    demo: {
      props: { open: false, ariaLabel: '设置对话框' },
      children: [
        node('strong', '设置', 'header'),
        node('p', '对话框内容。'),
        node('gt-button', '关闭', 'footer', { size: 'sm' }),
      ],
      stateToggle: 'open',
    },
  },
  {
    tag: 'gt-drawer',
    name: 'Drawer',
    group: 'overlays',
    summary: '侧边抽屉，支持位置、标题和 footer 插槽。',
    demo: {
      props: { open: false, position: 'right', ariaLabel: '详情抽屉' },
      children: [
        node('strong', '详情', 'header'),
        node('p', '抽屉内容。'),
        node('gt-button', '完成', 'footer', { size: 'sm' }),
      ],
      stateToggle: 'open',
    },
  },
  {
    tag: 'gt-menu',
    name: 'Menu',
    group: 'overlays',
    summary: '定位到 x、y 坐标的浮动菜单。',
    demo: {
      props: { visible: false, x: 24, y: 24 },
      children: [
        node('gt-menu-item', '打开'),
        node('gt-menu-divider'),
        node('gt-menu-item', '删除', undefined, { disabled: true }),
      ],
      stateToggle: 'visible',
    },
  },
  {
    tag: 'gt-menu-item',
    name: 'Menu Item',
    group: 'overlays',
    summary: '菜单中的单个可执行或禁用条目。',
    demo: { props: {}, children: [node('span', '菜单操作')] },
  },
  {
    tag: 'gt-menu-divider',
    name: 'Menu Divider',
    group: 'overlays',
    summary: '分隔菜单中的相关操作组。',
    demo: { props: {} },
  },
  {
    tag: 'gt-disclosure',
    name: 'Disclosure',
    group: 'overlays',
    summary: '可展开和收起的原生 details 风格内容区。',
    demo: {
      props: { open: false, heading: '高级选项' },
      children: [node('span', '展开后的内容。')],
    },
  },
  {
    tag: 'gt-popup-surface',
    name: 'Popup Surface',
    group: 'overlays',
    summary: '根据 open 与 variant 呈现的浮层容器。',
    demo: {
      props: { open: false, variant: 'floating' },
      children: [node('span', '浮层内容。')],
      stateToggle: 'open',
    },
  },
];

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
