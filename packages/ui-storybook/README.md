# GuYanTools UI Storybook

This package is the isolated showcase for the shared `gt-*` Custom Elements.

Run the development workbench from the repository root:

```powershell
pnpm run storybook
```

Build after the Stencil package has produced `dist`:

```powershell
pnpm run verify:storybook
```

Stories assign arrays and objects through DOM properties. The Storybook preview registers the generated ui-core loader and imports the shared light/dark tokens and overlay layer. Electron integration, preload contracts, plugin permissions, and business composition remain outside this package.

## Rust Component Gallery

Run `pnpm run gallery` at the repository root to compare the Web Components canvas with live Slint, GPUI and wgpu windows. See [usage and verification](../../docs/components/rust-component-gallery.md).
