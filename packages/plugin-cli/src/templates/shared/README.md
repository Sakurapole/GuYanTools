# GuYanTools Plugin

Run `pnpm install`, `pnpm run typecheck`, `pnpm run doctor --source` and `pnpm run test`.
Use `pnpm run dev` for a loopback preview of the bundled worker. Restart after edits.
For production run `pnpm run build`, `pnpm run validate`, `pnpm run doctor` and `pnpm run pack`.

This plugin targets host 1.2.0 and execution API 1. The host mounts the Remote UI page
as `page:main`. Keep the single worker entry and dispose subscriptions on abort.
Host approval of the worker digest and permissions is separate from package validation.
