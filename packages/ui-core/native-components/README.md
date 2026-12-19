# Native UI Design Fixtures and Boundary Contracts

The shared matrix and fixture JSON define GuYanTools' design language only. The matrix lists the component vocabulary, visual states, and token references; each fixture provides light/dark samples for kits to render.

A design fixture contains no interaction actions or expected event, focus, or accessibility output. Slint, wgpu, and GPUI may use different props, layout trees, event systems, focus handling, IME integration, accessibility bridges, animation, and rendering techniques. Their behavior is covered by framework-local tests, not by cross-framework equality checks.

Screenshot output is recorded per framework. Screenshots are used to inspect how each kit applies shared tokens and visual states; pixel equality across renderers is not an acceptance criterion.

Run `pnpm run native-components:generate` to regenerate design samples and Rust component IDs. Run `pnpm run native-components:test` to validate P0/P1 IDs, required light/dark samples, visual-state names, and token references.

The migration boundary is declared in `capability-matrix.json`. It covers all 60 Web Components and separates `constrained-generated`, `native-required`, `contract-only`, and `blocked`.

Use the following commands to regenerate or verify the boundary artifacts:

`pnpm run native-components:capabilities`
`pnpm run native-components:contracts`
`pnpm run native-components:readiness`
`pnpm run native-components:promotion`
`pnpm run native-components:check`

The generated TypeScript contract, Gallery status module, Rust capability table, and three native-required skeleton entry points are derived from the same source scan. Native UI design fixtures intentionally remain behavior-neutral.
