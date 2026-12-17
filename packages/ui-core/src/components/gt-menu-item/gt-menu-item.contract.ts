export const gtMenuItemStyleContract = {
  tag: 'gt-menu-item',
  parts: ["base","icon","label","suffix","arrow"] as const,
  variables: ["--gt-font-family","--gt-radius-xs","--gt-color-text","--gt-color-surface-muted","--gt-color-danger"] as const,
} as const;
