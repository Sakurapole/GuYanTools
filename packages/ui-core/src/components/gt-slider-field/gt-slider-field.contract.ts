export const gtSliderFieldStyleContract = {
  tag: 'gt-slider-field',
  parts: ['base', 'label', 'control', 'value', 'track', 'fill', 'input', 'thumb'] as const,
  variables: [
    '--gt-color-text',
    '--gt-font-family',
    '--gt-radius-xs',
    '--gt-color-surface',
    '--gt-color-text-muted',
  ] as const,
} as const;
