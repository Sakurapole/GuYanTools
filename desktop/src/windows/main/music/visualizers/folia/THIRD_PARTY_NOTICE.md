# Third-Party Notice: Folia Visualizers

The files under this directory are directly vendored from **Folia (`chthollyphile/folia-major`)** version `0.8.4` to provide the authentic implementations of the five music visualizers:

- `lumiere` (绘光)
- `nebbia` (雾笺)
- `metaphor` (隐喻)
- `pendolo` (时计)
- `cappella` (群唱)

## Licenses

- Upstream source code (`chthollyphile/folia-major`): **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE.AGPL-3.0.txt](./LICENSE.AGPL-3.0.txt).
- `components/visualizer/nebbia/nebbiaRaindrop.png`: **MIT License** (from `raindrop-fx`) — see [nebbiaRaindrop.LICENSE.txt](./components/visualizer/nebbia/nebbiaRaindrop.LICENSE.txt).
- `components/visualizer/cappella/avatar/*.png`: AI-generated assets — see [avatar/README.md](./components/visualizer/cappella/avatar/README.md).
- `components/visualizer/cappella/emo/*.png`: AI-generated assets — see [emo/README.md](./components/visualizer/cappella/emo/README.md).

## Host-Boundary Modifications

To run inside GuYanTools without changing Folia's rendering or animation implementations, only the following host-boundary adaptations were made:

1. Redirected `import { useTranslation } from 'react-i18next'` to `../../../host/i18n` in:
   - `components/visualizer/lumiere/VisualizerLumiere.tsx`
   - `components/visualizer/nebbia/VisualizerNebbia.tsx`
   - `components/visualizer/metaphor/VisualizerMetaphor.tsx`
   - `components/visualizer/cappella/VisualizerCappella.tsx`
2. Added minimal host-boundary shims:
   - `host/i18n.ts`
   - `components/visualizer/VisualizerShell.tsx` (omits Folia back button and mod stage slots; renders `FluidBackground` and `GeometricBackground`)
   - `hooks/usePlayerBottomBarBottomPx.ts` (reserves clearance above GuYanTools's bottom controls)
   - `stores/useMotionSettingsStore.ts`
   - `stores/useVisualizerSettingsStore.ts`
   - `services/analysis/beatAccents.ts`
   - `services/analysis/drumHits.ts`
   - `services/analysis/vocalEnvelope.ts`
   - `services/beatFx/beatFxLive.ts`
   - `services/fontStrokes/index.ts` (falls back to `nebbiaSkeleton.ts`)
3. Added `'pixi.js/unsafe-eval'` import inside `components/visualizer/pixi/loadPixi.ts` so PixiJS v8 runs under GuYanTools's strict CSP (`script-src` without `'unsafe-eval'`).
