# GuYanTools Vue remote widget

Run `pnpm install`, `pnpm run typecheck`, `pnpm run build` and `pnpm run doctor`. Use `pnpm run pack` to create an installable archive. The SDK must provide `@guyantools/plugin-sdk/vue`.

This starter requires platform 1.2.0, execution API 1 and Remote UI 1. It has no HTML entry. The host calls `activate(api, context, signal)` on demand; register the loaders before `await api.lifecycle.ready()` and dispose them on abort. The app package version is unrelated to the platform version.

`pnpm run dev` serves a loopback preview of the bundled module with a source map. Restart after edits. `pnpm run doctor --source` checks the source entry without loading the plugin. The production bundle includes `dist/worker.js` plus a `dist/worker.bundle.json` index of module keys and asset hashes. Widget entries are logical keys, not separate JS files.

The Vue adapter listens for session messages through `api.remoteUI.onMessage(listener)` and submits frames through `api.remoteUI.send(frame)`. Use `registerRemoteWidgets` rather than sending frames directly; its return value unregisters the loaders and disposes sessions.

The counter is a Remote UI v1 home widget. To add another widget, copy its manifest declaration and give it a unique ID such as `player` and an entry of `dist/widgets/player.js`. Create `widgets/player.ts` with a default Vue component export and a named `css` string. Add `player: () => import('../widgets/player')` to the loader map in `src/worker.ts`. Keep the keys equal to the widget IDs and imports literal so Vite can bundle their dependencies. The generated worker runs in the sandbox and needs an approved `ui.contribute` permission for its widgets to appear.
