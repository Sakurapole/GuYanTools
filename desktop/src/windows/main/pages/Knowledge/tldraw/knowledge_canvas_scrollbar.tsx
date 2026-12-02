import { createElement, useEffect, useRef, type ReactNode } from 'react';
import { defineCustomElements } from '@guyantools/ui-core';

export function KnowledgeCanvasScrollbar({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const hostRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    defineCustomElements();
    const host = hostRef.current as
      | (HTMLElement & {
          x?: boolean;
          y?: boolean;
          showOnHover?: boolean;
          alwaysVisible?: boolean;
          size?: number;
        })
      | null;
    if (!host) return;
    host.x = false;
    host.y = true;
    host.showOnHover = true;
    host.alwaysVisible = false;
    host.size = 6;
  }, []);

  return createElement(
    'gt-scrollbar',
    {
      ref: hostRef,
      className: `knowledge-tldraw-scrollbar${className ? ` ${className}` : ''}`,
    },
    children
  );
}
