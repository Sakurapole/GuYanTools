export const gtDialogStyleContract = {
  tag: 'gt-dialog',
  parts: ['base', 'layer', 'mask', 'panel', 'header', 'body', 'footer'] as const,
  portalParts: ['layer', 'mask', 'panel', 'header', 'body', 'footer'] as const,
  variables: [
    '--gt-dialog-width',
    '--gt-dialog-border-color',
    '--gt-dialog-background',
    '--gt-dialog-shadow',
    '--gt-dialog-radius',
    '--gt-dialog-header-background',
    '--gt-dialog-footer-background',
    '--gt-dialog-header-border',
    '--gt-dialog-footer-border',
    '--gt-dialog-overlay',
    '--gt-dialog-backdrop-filter',
    '--gt-overlay-z-index',
  ] as const,
} as const;
