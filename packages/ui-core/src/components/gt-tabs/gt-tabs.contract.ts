export const gtTabsStyleContract = {
  tag: 'gt-tabs',
  parts: ['base', 'tab', 'selected-tab', 'indicator', 'viewport', 'scroll-button'] as const,
  variables: ['--gt-tabs-indicator-color'] as const,
} as const;
