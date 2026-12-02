export const gtScrollbarStyleContract = {
  tag: 'gt-scrollbar',
  parts: ["content","viewport","rail-x","rail-y","thumb-x","thumb-y"] as const,
  variables: ["--gt-scrollbar-track","--gt-color-border","--gt-scrollbar-size","--gt-scrollbar-thumb","--gt-color-primary"] as const,
} as const;
