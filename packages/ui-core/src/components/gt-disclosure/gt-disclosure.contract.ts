export const gtDisclosureStyleContract = {
  tag: 'gt-disclosure',
  parts: ["base","summary","body"] as const,
  variables: ["--gt-font-family","--gt-color-border","--gt-radius-sm","--gt-color-surface-muted","--gt-color-text-muted","--gt-color-text","--gt-focus-ring"] as const,
} as const;
