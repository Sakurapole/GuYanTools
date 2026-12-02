export const gtColorPickerStyleContract = {
  tag: 'gt-color-picker',
  parts: [
    'base',
    'label',
    'body',
    'swatches',
    'swatch',
    'custom',
    'native',
    'input',
    'eyedropper',
    'reset',
  ] as const,
  variables: ['--gt-color-picker-swatch'] as const,
} as const;
