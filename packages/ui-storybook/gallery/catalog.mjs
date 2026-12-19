import { capabilities, generatedStories, implementationFor } from './capability.generated.mjs';

// Values use the public gt-* property names. Textual slots travel as label/heading/description.
const tools = [
  { id: 'file', label: '文件', icon: '▤' },
  { id: 'sync', label: '同步', icon: '↻' },
  { id: 'search', label: '搜索', icon: '⌕' },
  { id: 'add', label: '新建', icon: '+' },
  { id: 'star', label: '收藏', icon: '☆' },
];
const tree = {
  id: 'root',
  label: 'Workspace',
  kind: 'folder',
  children: [
    { id: 'child', label: 'Config file', kind: 'file' },
    { id: 'notes', label: 'Notes', kind: 'file' },
    { id: 'locked', label: 'Disabled', kind: 'file', disabled: true },
  ],
};
const range = { value: 40, min: 0, max: 100, step: 5, disabled: false, ariaLabel: 'Volume' };
const overlay = { open: true, closeOnMask: true, closeOnEsc: true, persistent: false };
const input = { value: 'Workbench', placeholder: 'Type here', disabled: false, readOnly: false };
const picker = { size: 'md', disabled: false, closeOnOutside: true };
const interaction = { disabled: false, focused: false, hovered: false, pressed: false };
const selection = { checked: true, size: 'md', ...interaction };
const button = { variant: 'primary', size: 'md', active: false, ...interaction };
const modes = [
  { value: 'standard', label: 'Standard' },
  { value: 'compact', label: 'Compact' },
  { value: 'disabled', label: 'Disabled', disabled: true },
];
const groups = {
  操作与反馈: {
    button: ['按钮', { label: 'Save changes', ...button, block: false, prefix: '', suffix: '' }],
    'icon-button': [
      '图标按钮',
      { label: 'Add item', icon: '+', ...button, variant: 'ghost', shape: 'square' },
    ],
    card: [
      '卡片',
      {
        heading: 'Connection status',
        description: 'Saved locally.',
        footer: 'Just now',
        variant: 'default',
        padding: 'md',
        radius: 'md',
        hoverable: true,
        interactive: false,
        bordered: true,
      },
    ],
    field: [
      '表单字段',
      {
        label: 'Display name',
        required: true,
        hint: 'Used by the workspace.',
        error: '',
        value: 'Workbench',
        layout: 'vertical',
      },
    ],
    'empty-state': [
      '空状态',
      {
        title: 'No components',
        description: 'Choose a story to begin.',
        compact: false,
        actionLabel: 'Create component',
      },
    ],
    'state-card': [
      '状态卡片',
      {
        title: 'Restoring workspace',
        description: 'Loading saved layout.',
        state: 'loading',
        compact: false,
      },
    ],
  },
  表单与选择: {
    input: ['输入框', { ...input, type: 'text', size: 'md' }],
    textarea: [
      '多行输入',
      { ...input, value: 'Longer notes', rows: 4, resize: 'vertical', maxLength: 250 },
    ],
    checkbox: ['复选框', { label: 'Enable notifications', ...selection, indeterminate: false }],
    radio: [
      '单选框',
      { label: 'Standard', ...selection, checked: false, value: 'standard', name: 'mode' },
    ],
    switch: ['开关', { ...selection, ariaLabel: 'Automatic sync' }],
    tabs: [
      '标签页',
      {
        value: 'overview',
        size: 'md',
        variant: 'line',
        items: [
          { value: 'overview', label: 'Overview' },
          { value: 'activity', label: 'Activity' },
          modes[2],
        ],
      },
    ],
    select: [
      '下拉选择',
      { value: 'standard', ...picker, placeholder: 'Choose a mode', options: modes },
    ],
    range: ['滑动条', range],
    'slider-field': ['数值滑块', { ...range, label: 'Volume', unit: '%' }],
    'color-picker': [
      '颜色选择',
      {
        value: '#66ccff',
        label: 'Accent',
        swatches: ['#66ccff', '#22c55e', '#f97316'],
        allowTransparent: true,
        allowEmpty: false,
        showInput: true,
        size: 'md',
      },
    ],
    'file-input': [
      '文件选择',
      { label: 'Choose JSON file', accept: '.json', multiple: false, disabled: false },
    ],
    'suggest-input': [
      '建议输入',
      {
        value: '',
        suggestions: ['Home', 'Settings', 'Plugins'],
        placeholder: 'Search pages',
        disabled: false,
      },
    ],
    'font-picker': [
      '字体选择',
      {
        value: 'Consolas',
        options: ['Consolas', 'Inter', 'Segoe UI'].map((value) => ({ value, label: value })),
      },
    ],
    'date-picker': [
      '日期选择',
      {
        value: '2026-11-14',
        ...picker,
        clearable: true,
        placeholder: '选择日期',
        min: '',
        max: '',
      },
    ],
    'time-picker': [
      '时间选择',
      { value: '09:30', ...picker, minuteStep: 5, placeholder: '选择时间' },
    ],
    'date-time-picker': [
      '日期时间',
      {
        value: '2026-11-14T09:30',
        mode: 'datetime',
        ...picker,
        minuteStep: 5,
        clearable: true,
        valueFormat: 'datetime-local',
      },
    ],
  },
  弹层与菜单: {
    tooltip: [
      '提示气泡',
      {
        label: 'Hover target',
        content: 'Helpful context',
        open: true,
        placement: 'top',
        delay: 250,
        disabled: false,
      },
    ],
    dialog: [
      '对话框',
      {
        heading: 'Settings',
        description: 'Dialog content',
        actionLabel: 'Close',
        ...overlay,
        modal: true,
        ariaLabel: 'Settings dialog',
      },
    ],
    drawer: [
      '抽屉',
      {
        heading: 'Details',
        description: 'Drawer content',
        actionLabel: 'Done',
        ...overlay,
        position: 'right',
        width: '320px',
        overlay: true,
        ariaLabel: 'Details drawer',
      },
    ],
    menu: [
      '菜单',
      {
        label: '人物和食物',
        open: true,
        visible: true,
        x: 12,
        y: 12,
        closeOnClickOutside: true,
        items: [
          { id: 'gatsby', label: '杰·盖茨比' },
          { id: 'daisy', label: '黛西·布坎南', icon: '◇' },
          { divider: true },
          { id: 'nick', label: '尼克·卡拉威' },
          {
            id: 'other',
            label: '其他',
            children: [
              { id: 'jordan', label: '乔丹·贝克' },
              { id: 'tom', label: '汤姆·布坎南' },
              {
                id: 'food',
                label: '食物',
                children: [
                  { id: 'pie', label: '苹果派' },
                  { id: 'sandwich', label: '三明治' },
                ],
              },
              { id: 'more', label: '其他', disabled: true, children: [{ id: 'tea', label: '茶' }] },
            ],
          },
        ],
      },
    ],
    'menu-item': ['菜单项', { label: 'Menu action', danger: false, disabled: false }],
    'menu-divider': ['菜单分隔线', {}],
    disclosure: [
      '折叠面板',
      { heading: 'Advanced options', description: 'Expanded content', open: true },
    ],
    'popup-surface': [
      '浮层容器',
      {
        ...overlay,
        modelValue: true,
        variant: 'floating',
        description: 'Floating content',
        closeOnOutside: true,
      },
    ],
  },
  布局: {
    'panel-header': [
      '面板标题',
      { heading: 'Files', subtitle: 'Local workspace', actionLabel: 'Add' },
    ],
    toolbar: [
      '工具栏',
      {
        density: 'compact',
        wrap: true,
        align: 'start',
        items: [
          { id: 'new', label: 'New' },
          { id: 'refresh', label: 'Refresh' },
        ],
      },
    ],
    'setting-row': [
      '设置行',
      {
        label: 'Automatic sync',
        hint: 'Sync recent configuration',
        value: 'Enabled',
        checked: true,
        ...interaction,
        bordered: true,
      },
    ],
    scrollbar: [
      '滚动条',
      { x: false, y: true, showOnHover: false, alwaysVisible: true, smoothWheel: true, size: 6 },
    ],
  },
  结构与工具: {
    'tag-chip': ['标签', { label: 'Connected', color: '#10b981', removable: true, subtle: false }],
    link: [
      '链接',
      {
        label: 'Open documentation',
        href: 'https://example.com',
        target: '_blank',
        rel: 'noreferrer',
      },
    ],
    'file-icon': ['文件图标', { name: 'settings.json', isDir: false }],
    tree: [
      '树形控件',
      {
        nodes: [tree],
        expandedIds: ['root'],
        selectedId: '',
        indentSize: 16,
        emptyText: '暂无内容',
      },
    ],
    'tree-node-item': [
      '树节点',
      { node: tree, expandedIds: ['root'], selectedId: '', level: 0, indentSize: 16 },
    ],
    'transfer-box': [
      '穿梭框',
      {
        items: [
          { key: 'one', label: 'First' },
          { key: 'two', label: 'Pinned', locked: true },
          { key: 'three', label: 'Disabled', disabled: true },
          { key: 'four', label: 'Fourth' },
        ],
        modelValue: ['two'],
        sourceTitle: '可选项',
        targetTitle: '已选择',
      },
    ],
  },
  动态交互: {
    'morph-icon': ['形变图标', { shape: 'play' }],
    'animated-number': ['动态数字', { value: 128.6, precision: 1, suffix: ' MB/s' }],
    'shared-layout': ['布局过渡', { items: ['SSH', 'FTP', 'Todo'] }],
    'magnetic-dock': ['快捷工具栏', { items: tools }],
    spotlight: ['聚光效果', { label: '工作区 · 本地', actionLabel: '打开' }],
    'command-palette': ['命令面板', { items: tools, placeholder: '查找命令' }],
    'progress-ring': ['进度环', { value: 42, failed: false }],
    'liquid-progress': ['液体进度', { value: 34 }],
    'activity-wave': [
      '活动波形',
      {
        samples: Array.from(
          { length: 40 },
          (_, i) => Math.round(50 + 42 * Math.sin(i * 0.55)) / 100
        ),
      },
    ],
    'stream-text': ['流式文本', { text: '正在读取本地文件…', streaming: true }],
    'skeleton-morph': [
      '骨架屏',
      { loading: true, lines: 3, heading: '知识库已同步', description: '已更新 24 份本地文档' },
    ],
    'reorder-list': ['列表重排', { items: tools }],
    'expandable-card': [
      '展开卡片',
      { heading: '本地工作区', expanded: false, description: '已同步 24 份文档，有 3 个待办。' },
    ],
    'radial-menu': ['环形菜单', { items: tools, open: false }],
    'toast-stack': [
      '通知堆栈',
      {
        items: [
          { id: '1', message: '文件已归档', undoLabel: '撤销' },
          { id: '2', message: '设置已保存' },
          { id: '3', message: '同步完成' },
        ],
        expanded: false,
      },
    ],
    'action-confirm': ['长按确认', { holdMs: 900, label: '长按归档', disabled: false }],
    'animated-timeline': [
      '流程时间线',
      { steps: ['扫描文件', '计算差异', '传输', '校验'], current: 0, failed: false },
    ],
    'compare-slider': ['对比滑块', { value: 50 }],
    'status-beacon': ['状态指示灯', { status: 'connecting' }],
    'completion-burst': ['完成动效', { count: 16, label: '完成任务' }],
  },
  'Rust 基础': { text: ['文本', { value: 'GuYanTools', tone: 'default' }] },
};
const extraControls = {
  'icon-button': { ariaLabel: 'Add item' },
  tabs: { stretch: false },
  select: { animation: 'slideScale' },
  'slider-field': { valueText: '' },
  'color-picker': { ariaLabel: 'Accent', placeholder: '#66ccff' },
  'suggest-input': { size: 'md' },
  'date-time-picker': {
    placeholder: '选择日期和时间',
    datePlaceholder: '日期',
    timePlaceholder: '时间',
  },
  toolbar: { align: 'start' },
  scrollbar: { thumbColor: '', thumbHoverColor: '', trackColor: '' },
  'transfer-box': { sourceEmptyText: '暂无可选项', targetEmptyText: '暂无选择项' },
  'stream-text': { follow: true, label: '输出' },
  'progress-ring': { label: '任务进度' },
  'activity-wave': { label: '活动强度' },
  'liquid-progress': { label: '容量' },
  'compare-slider': { label: '对比位置' },
  'status-beacon': { label: '' },
};
export const stories = Object.entries(groups).flatMap(([group, entries]) =>
  Object.entries(entries).map(([id, [title, props]]) => ({
    group,
    id,
    title,
    props: { ...props, ...extraControls[id] },
    tag: id === 'text' ? 'span' : 'gt-' + id,
  }))
);
export const kits = { slint: 'Slint', gpui: 'GPUI', wgpu: 'wgpu' };
export { capabilities, generatedStories, implementationFor };
export const options = {
  'toolbar.align': ['start', 'center', 'end', 'between'],
  'select.animation': ['fade', 'slide', 'scale', 'slideScale'],
  'switch.size': ['sm', 'md'],
  'checkbox.size': ['sm', 'md'],
  'radio.size': ['sm', 'md'],
  'button.variant': ['primary', 'secondary', 'ghost', 'danger'],
  'icon-button.variant': ['primary', 'secondary', 'ghost', 'danger'],
  'card.variant': ['default', 'muted', 'elevated'],
  'icon-button.shape': ['square', 'circle'],
  'tabs.variant': ['line', 'segmented'],
  'input.type': ['text', 'password', 'number', 'search'],
  'textarea.resize': ['none', 'vertical', 'horizontal', 'both'],
  'drawer.position': ['left', 'right'],
  'tooltip.placement': ['top', 'bottom', 'left', 'right'],
  'morph-icon.shape': ['play', 'pause', 'check', 'close', 'plus'],
  status: ['online', 'connecting', 'error', 'offline'],
  state: ['info', 'loading', 'empty', 'error'],
  'date-time-picker.mode': ['date', 'datetime'],
  'date-time-picker.valueFormat': ['date', 'datetime-local', 'sql', 'timestamp'],
  'field.layout': ['vertical', 'horizontal'],
  padding: ['none', 'sm', 'md', 'lg'],
  radius: ['none', 'sm', 'md', 'lg'],
  density: ['compact', 'normal'],
  tone: ['default', 'muted'],
  size: ['sm', 'md', 'lg'],
};
export function updateProps(id, props, key, value) {
  props[key] = value;
  if (id === 'menu' && (key === 'open' || key === 'items')) {
    if (key === 'open') props.visible = value;
    delete props.menuPath;
    delete props.menuFocus;
  }
  if (key === 'open' && id === 'popup-surface') props.modelValue = value;
}

// Reject malformed sample rows before updating any of the four renderers.
export function validControl(story, key, value) {
  const sample = story.props[key];
  if (typeof sample === 'number') {
    if (!Number.isFinite(value)) return false;
    if (key === 'precision') return Number.isInteger(value) && value >= 0 && value <= 20;
    if (key === 'minuteStep') return Number.isInteger(value) && value > 0 && value <= 60;
    if (
      ['rows', 'lines', 'count', 'maxLength', 'holdMs', 'indentSize', 'level', 'size'].includes(key)
    )
      return Number.isInteger(value) && value >= 0 && value <= 10000;
    return key !== 'step' || value > 0;
  }
  if (typeof sample !== 'object') return true;
  const node = (n) =>
    typeof n?.id === 'string' &&
    typeof n.label === 'string' &&
    (n.children === undefined || (Array.isArray(n.children) && n.children.every(node)));
  if (key === 'node') return node(value);
  if (!Array.isArray(value)) return false;
  if (key === 'nodes') return value.every(node);
  if (['expandedIds', 'modelValue'].includes(key)) return value.every((v) => typeof v === 'string');
  if (key === 'items' || key === 'options') {
    if (story.id === 'shared-layout') return value.every((v) => typeof v === 'string');
    const idField =
      key === 'options' || story.id === 'tabs'
        ? 'value'
        : story.id === 'transfer-box'
          ? 'key'
          : 'id';
    const textField = story.id === 'toast-stack' ? 'message' : 'label';
    const ids = new Set();
    return value.every((item) => {
      if (
        story.id === 'toolbar' &&
        ((item?.slot !== undefined && !['leading', 'main', 'trailing'].includes(item.slot)) ||
          (item?.disabled !== undefined && typeof item.disabled !== 'boolean') ||
          !item?.label?.trim?.())
      )
        return false;
      if (story.id === 'menu') {
        if (item?.divider === true) return item.children === undefined;
        if (item?.children !== undefined && !validControl(story, key, item.children)) return false;
        if (item?.icon !== undefined && typeof item.icon !== 'string') return false;
        if (item?.disabled !== undefined && typeof item.disabled !== 'boolean') return false;
        if (item?.danger !== undefined && typeof item.danger !== 'boolean') return false;
      }
      if (
        !item ||
        !['string', 'number'].includes(typeof item[idField]) ||
        typeof item[textField] !== 'string' ||
        ids.has(item[idField])
      )
        return false;
      ids.add(item[idField]);
      return true;
    });
  }
  return value.every((entry) => typeof entry === typeof sample[0]);
}
