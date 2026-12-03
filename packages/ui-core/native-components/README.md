# Native Component Contracts

The Web Component contracts in `packages/ui-core/src/components/gt-*/*.contract.ts` remain the behavioral source for public names. `component-matrix.json` records the normalized native contract consumed by future Slint, GPUI, and wgpu kits.

The contract is deliberately framework-neutral. A native kit must preserve props, semantic states, events, focus behavior, keyboard/IME behavior, and accessibility fields. It may implement layout and drawing differently.

Run `pnpm run native-components:generate` to regenerate fixture JSON and Rust contract data. Run `pnpm run native-components:test` to validate P0/P1 IDs and fixture parity.
