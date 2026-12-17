import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';
import { h } from 'vue';
import App from './App.vue';

export function createPage(api: PluginRuntimeApi) {
  return { default: () => h(App, { api }), css };
}

// Remote UI receives styles with the first frame, not through a document stylesheet.
const css = `
.hello-plugin { min-height: 100%; box-sizing: border-box; padding: clamp(22px, 5vw, 64px); background: var(--gt-color-background, transparent); color: var(--gt-color-text, inherit); }
.hello-plugin__content { width: min(1100px, 100%); margin: 0 auto; }
.hello-plugin__header { max-width: 720px; margin-bottom: 30px; }
.hello-plugin__eyebrow { margin: 0 0 12px; color: var(--gt-color-primary, #376bcc); font-size: 11px; font-weight: 800; letter-spacing: .14em; }
h1 { margin: 0 0 10px; font-size: clamp(28px, 4vw, 42px); line-height: 1.12; letter-spacing: -.04em; }
.hello-plugin__header p:last-child, .hello-plugin__card p { color: var(--gt-color-text-secondary, #64748b); line-height: 1.65; }
.hello-plugin__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.hello-plugin__card { min-width: 0; padding: 22px; border: 1px solid var(--gt-color-outline-variant, #dbe1e8); border-radius: 16px; }
.hello-plugin__card--network { grid-column: 1 / -1; }
.hello-plugin__card-head { display: flex; align-items: center; gap: 10px; }
.hello-plugin__card-head span { display: grid; width: 28px; height: 28px; place-items: center; border-radius: 9px; color: var(--gt-color-primary, #376bcc); background: color-mix(in srgb, var(--gt-color-primary, #376bcc) 12%, transparent); font-size: 11px; font-weight: 800; }
h2 { margin: 0; font-size: 16px; }
.hello-plugin__message { margin: 22px 0 8px; font-weight: 650; }
.hello-plugin__counter { font-size: 13px; }
.hello-plugin__counter strong { color: var(--gt-color-primary, #376bcc); }
.hello-plugin__result { display: grid; gap: 6px; padding: 13px; margin: 16px 0; border: 1px solid var(--gt-color-outline-variant, #dbe1e8); border-radius: 12px; background: color-mix(in srgb, var(--gt-color-primary, #376bcc) 5%, var(--gt-color-background, transparent)); }
.hello-plugin__result span, .hello-plugin__api { overflow-wrap: anywhere; color: var(--gt-color-text-secondary, #64748b); font-size: 11px; }
.hello-plugin__result--todo span { color: var(--gt-color-text-secondary, #64748b); font-size: 12px; }
.hello-plugin__network-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin: 18px 0 12px; }
.hello-plugin__status { font-size: 12px; color: var(--gt-color-text-secondary, #64748b); }
.hello-plugin__status--success { color: var(--gt-color-success, #16804a); }
.hello-plugin__status--error { color: var(--gt-color-danger, #c73535); }
.hello-plugin__status--loading { color: var(--gt-color-primary, #376bcc); }
.hello-plugin__error { color: var(--gt-color-danger, #c73535) !important; font-size: 12px; overflow-wrap: anywhere; }
.hello-plugin__muted { color: var(--gt-color-text-secondary, #64748b); }
.hello-plugin__api { display: block; margin-top: 15px; }
.hello-plugin__footer { margin-top: 22px; color: var(--gt-color-text-secondary, #64748b); font-size: 11px; line-height: 1.6; }
button { border: 0; padding: 10px 16px; border-radius: 9px; font: inherit; color: white; background: var(--gt-color-primary, #376bcc); cursor: pointer; }
button:disabled { opacity: .6; cursor: default; }
@media (max-width: 640px) { .hello-plugin__grid { grid-template-columns: minmax(0, 1fr); } .hello-plugin__card--network { grid-column: auto; } }
`;
