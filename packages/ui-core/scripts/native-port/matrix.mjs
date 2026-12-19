// The only tag-specific input: how to populate the public properties and slots.
export const profiles = {
  'gt-switch': { family: 'selection' },
  'gt-radio': { family: 'selection' },
  'gt-checkbox': { family: 'selection', mixed: true },
  'gt-button': { family: 'action', named: true, block: true },
  'gt-icon-button': { family: 'action', circle: true },
  'gt-setting-row': { family: 'layout', control: 'gt-switch', fields: ['label', 'hint', 'value'] },
  'gt-card': {
    family: 'composition',
    axes: {
      variant: ['default', 'muted', 'elevated'],
      padding: ['md', 'none', 'sm', 'lg'],
      radius: ['md', 'none', 'sm', 'lg'],
      bordered: [true, false],
    },
  },
  'gt-toolbar': {
    family: 'composition',
    axes: {
      density: ['normal', 'compact'],
      wrap: [false, true],
      align: ['start', 'center', 'end', 'between'],
    },
  },
  'gt-panel-header': { family: 'composition', axes: {} },
};

const fixtures = {
  'gt-card': [
    { heading: 'Connection status', description: 'Saved locally.', footer: 'Just now' },
    { heading: '', description: 'Saved locally.', footer: '' },
    {
      heading: 'Workspace configuration',
      description: 'Synchronize recent settings and validate the active connection before saving.',
      footer: '',
    },
  ],
  'gt-toolbar': [
    { items: [{ label: 'New' }, { label: 'Refresh' }] },
    {
      items: [
        { label: 'New document', slot: 'leading' },
        { label: 'Refresh page', slot: 'trailing' },
        { label: 'Details', slot: 'main', disabled: true },
      ],
    },
    {
      items: [
        { label: 'Open', slot: 'main' },
        { label: 'Save', slot: 'main' },
        { label: 'More', slot: 'trailing' },
      ],
    },
    { items: [] },
  ],
  'gt-panel-header': [
    { heading: 'Files', subtitle: 'Local workspace', actionLabel: 'Add' },
    { heading: 'Files', subtitle: '', actionLabel: '' },
    {
      heading: 'Synchronize all recent workspace settings automatically',
      subtitle: 'Sync recent configuration',
      actionLabel: 'Open',
    },
  ],
};
export const variants = ['primary', 'secondary', 'ghost', 'danger'];
export const sizes = ['sm', 'md', 'lg'];

const both = [false, true];
function product(axes) {
  let cases = [{}];
  for (const [name, values] of Object.entries(axes)) {
    cases = cases.flatMap((item) => values.map((value) => ({ ...item, [name]: value })));
  }
  return cases;
}

export function matrix(tag) {
  const profile = profiles[tag];
  if (profile.family === 'layout') {
    const label = 'Automatic sync';
    const hint = 'Sync recent configuration';
    return product({
      tag: [tag],
      theme: ['light', 'dark'],
      checked: both,
      bordered: both,
      available: [240, 440],
      content: [
        { label, hint, value: 'Enabled' },
        { label, hint: '', value: '' },
        { label, hint: '', value: 0 },
        { label, hint, value: '' },
        {
          label: 'Synchronize all recent changes to this workspace automatically',
          hint,
          value: 'Enabled',
        },
      ],
    });
  }
  if (profile.family === 'composition') {
    return product({
      tag: [tag],
      theme: ['light', 'dark'],
      available: [240, 440],
      ...profile.axes,
      content: fixtures[tag],
    });
  }
  const shared = { tag: [tag], theme: ['light', 'dark'], disabled: both };
  if (profile.family === 'selection') {
    return product({
      ...shared,
      size: ['sm', 'md'],
      checked: both,
      indeterminate: profile.mixed ? both : [false],
    });
  }
  const content = [
    { name: 'empty' },
    { name: 'icon', prefix: true },
    { name: 'label', label: 'Save' },
    { name: 'long', label: 'Save changes to the current workspace', prefix: true },
    { name: 'leading', label: 'Save', prefix: true },
  ];
  if (profile.named)
    content.push(
      { name: 'trailing', label: 'Save', suffix: true },
      { name: 'both', label: 'Save', prefix: true, suffix: true }
    );
  if (profile.block) content.push({ name: 'block', block: true, label: 'Save', prefix: true });
  if (profile.circle)
    content.push(
      { name: 'circle', circle: true, prefix: true },
      { name: 'pill', circle: true, prefix: true, label: 'Save' }
    );
  return product({ ...shared, size: sizes, variant: variants, active: both, content });
}
