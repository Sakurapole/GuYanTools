import type { PluginMainWindowPosition } from '@guyantools/plugin-sdk';

type PositionStyle = Record<string, string>;

function pixels(value: number) {
  return `${value}px`;
}

function baseStyle(): PositionStyle {
  return {
    top: 'auto',
    right: 'auto',
    bottom: 'auto',
    left: 'auto',
    transform: 'none',
  };
}

/** Convert the manifest position into a constrained style for the host-owned wrapper. */
export function mainWindowPluginPositionStyle(
  position?: PluginMainWindowPosition,
  fallbackIndex = 0
): PositionStyle {
  if (!position) {
    return {
      ...baseStyle(),
      right: '18px',
      bottom: `${58 + Math.max(0, fallbackIndex) * 48}px`,
    };
  }
  if (position.mode === 'absolute') {
    return {
      ...baseStyle(),
      left: pixels(position.x),
      top: pixels(position.y),
    };
  }

  const x = position.offset?.x ?? 0;
  const y = position.offset?.y ?? 0;
  const style = baseStyle();
  switch (position.anchor) {
    case 'top-left':
      style.left = pixels(x);
      style.top = pixels(y);
      break;
    case 'top-center':
      style.left = '50%';
      style.top = pixels(y);
      style.transform = 'translateX(-50%)';
      break;
    case 'top-right':
      style.right = pixels(-x);
      style.top = pixels(y);
      break;
    case 'center-left':
      style.left = pixels(x);
      style.top = '50%';
      style.transform = 'translateY(-50%)';
      break;
    case 'center':
      style.left = '50%';
      style.top = '50%';
      style.transform = 'translate(-50%, -50%)';
      break;
    case 'center-right':
      style.right = pixels(-x);
      style.top = '50%';
      style.transform = 'translateY(-50%)';
      break;
    case 'bottom-left':
      style.left = pixels(x);
      style.bottom = pixels(-y);
      break;
    case 'bottom-center':
      style.left = '50%';
      style.bottom = pixels(-y);
      style.transform = 'translateX(-50%)';
      break;
    case 'bottom-right':
      style.right = pixels(-x);
      style.bottom = pixels(-y);
      break;
  }
  return style;
}
