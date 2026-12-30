import React, { forwardRef } from 'react';
import { MotionValue } from 'framer-motion';
import { AudioBands, Theme } from '../../types';
import { resolveThemeFontStack, resolveThemeFontWeight } from '../../utils/fontStacks';
import { type VisualizerSharedProps } from './definition';
import FluidBackground from './backgrounds/common/FluidBackground';
import GeometricBackground from './backgrounds/common/GeometricBackground';

type VisualizerShellSharedProps = Pick<
  VisualizerSharedProps,
  | 'coverUrl'
  | 'isDaylight'
  | 'seed'
  | 'visualizerOpacity'
  | 'background'
  | 'staticMode'
  | 'backgroundStaticMode'
  | 'paused'
  | 'onBack'
  | 'isPanelOpen'
  | 'alwaysShowBackButton'
  | 'onPlayerPanelGuideHotspotChange'
  | 'isPreviewMode'
>;

interface VisualizerShellProps {
  theme: Theme;
  audioPower: MotionValue<number>;
  audioBands: AudioBands;
  sharedProps?: VisualizerShellSharedProps;
  visualizerOpacity?: number;
  renderBackground?: boolean;
  children: React.ReactNode;
  className?: string;
}

const VisualizerShell = forwardRef<HTMLDivElement, VisualizerShellProps>(
  (
    {
      theme,
      audioPower,
      audioBands,
      sharedProps,
      visualizerOpacity = 1,
      renderBackground = true,
      children,
      className = '',
    },
    ref
  ) => {
    const resolvedVisualizerOpacity = sharedProps?.visualizerOpacity ?? visualizerOpacity;
    const resolvedStaticMode =
      sharedProps?.backgroundStaticMode ?? sharedProps?.staticMode ?? false;
    const resolvedPaused = sharedProps?.paused ?? false;
    const bgConfig = sharedProps?.background;
    const useCoverColorBg = bgConfig?.common?.useCoverColorBg ?? false;
    const scrimOpacity = useCoverColorBg ? (bgConfig?.common?.opacity ?? 0.75) : 1;
    const disableGeometric = bgConfig?.common?.disableGeometricBackground ?? false;
    const disableVignette = bgConfig?.common?.disableVignette ?? false;

    const fontClassName =
      theme.fontStyle === 'mono'
        ? 'font-mono'
        : theme.fontStyle === 'serif'
          ? 'font-serif'
          : 'font-sans';

    const fontFamily = resolveThemeFontStack(theme);
    const fontWeight = resolveThemeFontWeight(theme, 400);

    return (
      <div
        ref={ref}
        className={`folia-visualizer-root relative w-full h-full overflow-hidden select-none ${fontClassName} ${className}`}
        style={{
          fontFamily,
          fontWeight,
          color: theme.primaryColor,
          backgroundColor: renderBackground ? theme.backgroundColor : undefined,
          opacity: resolvedVisualizerOpacity,
        }}
      >
        {renderBackground && (
          <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
            {useCoverColorBg && (
              <div className="absolute inset-0 z-0">
                <FluidBackground coverUrl={sharedProps?.coverUrl} theme={theme} />
              </div>
            )}
            <div
              className="absolute inset-0 z-0 transition-all duration-1000"
              style={{
                backgroundColor: theme.backgroundColor,
                opacity: scrimOpacity,
              }}
            />
            {!resolvedStaticMode && (
              <div className="absolute inset-0 z-0">
                <GeometricBackground
                  theme={theme}
                  audioPower={audioPower}
                  audioBands={audioBands}
                  seed={sharedProps?.seed}
                  hideShapes={disableGeometric}
                  disableVignette={disableVignette}
                  paused={resolvedPaused}
                />
              </div>
            )}
          </div>
        )}
        {children}
      </div>
    );
  }
);

VisualizerShell.displayName = 'VisualizerShell';

export default VisualizerShell;
