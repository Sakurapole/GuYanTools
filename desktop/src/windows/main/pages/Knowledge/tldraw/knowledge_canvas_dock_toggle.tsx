import { createElement, useEffect, type PointerEvent } from 'react';
import { defineCustomElements } from '@guyantools/ui-core';

export interface KnowledgeCanvasDockToggleProps {
  side: 'left' | 'right';
  collapsed: boolean;
  label: string;
  onToggle: () => void;
}

const CHEVRON_LEFT_PATH = 'M9.75 4.5L6.25 8L9.75 11.5';
const CHEVRON_RIGHT_PATH = 'M6.25 4.5L9.75 8L6.25 11.5';

export function KnowledgeCanvasDockToggle({
  side,
  collapsed,
  label,
  onToggle,
}: KnowledgeCanvasDockToggleProps) {
  useEffect(() => {
    defineCustomElements();
  }, []);

  const pointsRight = side === 'left' ? collapsed : !collapsed;
  const iconPath = pointsRight ? CHEVRON_RIGHT_PATH : CHEVRON_LEFT_PATH;

  return createElement(
    'gt-icon-button',
    {
      className: `knowledge-tldraw-dock-toggle knowledge-tldraw-dock-toggle--${side}`,
      variant: 'ghost',
      size: 'sm',
      type: 'button',
      title: label,
      'aria-label': label,
      'aria-expanded': !collapsed,
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        event.stopPropagation();
      },
      onClick: onToggle,
    },
    <svg
      className="knowledge-tldraw-dock-toggle__icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d={iconPath}
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
