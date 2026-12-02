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
