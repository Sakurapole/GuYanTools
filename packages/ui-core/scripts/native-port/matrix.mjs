// The only tag-specific input: how to populate the public properties and slots.
export const profiles = {
  'gt-switch': { family: 'selection' },
  'gt-radio': { family: 'selection' },
  'gt-checkbox': { family: 'selection', mixed: true },
  'gt-button': { family: 'action', named: true, block: true },
  'gt-icon-button': { family: 'action', circle: true },
  'gt-setting-row': { family: 'layout', control: 'gt-switch', fields: ['label', 'hint', 'value'] },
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
