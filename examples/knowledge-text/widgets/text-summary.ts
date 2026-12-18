export { default } from '../src/ui/card.vue';
export const css = `
article { display:grid; align-content:center; gap:6px; padding:6px; font-size:13px; }
strong, p { margin:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
p { opacity:.78; }
button { justify-self:start; padding:4px 8px; font:inherit; cursor:pointer; color:var(--gt-color-primary,currentColor); border:1px solid currentColor; background:transparent; border-radius:6px; }
`;
