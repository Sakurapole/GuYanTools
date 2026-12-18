export { default } from './Main.vue';
export const css = `:root { color-scheme: light; }
* { box-sizing: border-box; }
.studio { min-height: 100%; padding: 22px; background: #f4f8fb; color: #10212b; font-family: Inter, ui-sans-serif, system-ui, sans-serif; font-size: 13px; }
.studio.dark { background: #17242a; color: #e5f0f2; color-scheme: dark; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.bar nav { display: flex; gap: 6px; flex-wrap: wrap; }
.eyebrow { display: block; margin-bottom: 5px; color: #147d92; font-size: 10px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
h1 { margin: 0 0 18px; font-size: 26px; letter-spacing: -.04em; } h2 { margin: 0; font-size: 16px; }
.columns { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(280px, .75fr); gap: 14px; margin-top: 14px; align-items: start; }
.box { border: 1px solid #dce8ed; border-radius: 15px; padding: 16px; background: #fff; box-shadow: 0 8px 24px rgba(34,77,91,.06); }
.dark .box { border-color: #324850; background: #20343c; } .stack { display: grid; gap: 12px; }
small { display: block; color: #71828a; font-size: 11px; line-height: 1.5; } .dark small { color: #a9c0c5; }
p { margin: 0; color: #60727c; line-height: 1.55; } .dark p { color: #bed0d4; }
button, input, select, textarea { border: 1px solid #d5e4e8; border-radius: 9px; padding: 8px 10px; background: #fff; color: #29434d; font: inherit; font-size: 12px; }
button { cursor: pointer; font-weight: 700; } button:hover { border-color: #66ccdd; background: #f2fcfd; } button:disabled { cursor: default; opacity: .48; }
button[aria-pressed="true"], button.primary { border-color: #147d92; background: #147d92; color: #fff; }
.row { display: flex; flex-wrap: wrap; gap: 7px; } .line { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 12px; text-align: left; }
.line strong, .line span { display: block; } .line span { color: #7a8d94; font-size: 11px; }
.line small { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
input, select, textarea { width: 100%; } textarea { resize: vertical; }
label { display: grid; gap: 6px; color: #526a73; font-size: 11px; font-weight: 700; }
progress { width: 100%; height: 8px; accent-color: #20b486; } .history { display: grid; gap: 2px; padding-top: 8px; border-top: 1px solid #edf2f4; }
.compact .columns { grid-template-columns: 1fr; } .compact { padding: 14px; }
@media (max-width: 760px) { .bar { align-items: flex-start; flex-wrap: wrap; } .columns { grid-template-columns: 1fr; } }
`;
