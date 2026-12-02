import type { ReactNode } from 'react';

const NETWORK_CARD_DEVICE_KINDS = new Set([
  'network-client',
  'network-server',
  'network-router',
  'network-switch',
  'network-firewall',
  'network-wireless',
  'network-load-balancer',
  'network-container',
  'network-storage',
]);

export function isKnowledgeNetworkKind(kind: string): boolean {
  return kind.startsWith('network-');
}

export function isKnowledgeNetworkDeviceCardKind(kind: string): boolean {
  return NETWORK_CARD_DEVICE_KINDS.has(kind);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildCloudPath(width: number, height: number, pad = 2): string {
  const left = pad;
  const top = pad;
  const w = Math.max(24, width - pad * 2);
  const h = Math.max(20, height - pad * 2);
  const x = (ratio: number) => Number((left + w * ratio).toFixed(2));
  const y = (ratio: number) => Number((top + h * ratio).toFixed(2));

  return [
    `M ${x(0.24)} ${y(0.88)}`,
    `C ${x(0.09)} ${y(0.88)}, ${x(0.02)} ${y(0.76)}, ${x(0.03)} ${y(0.62)}`,
    `C ${x(0.04)} ${y(0.49)}, ${x(0.12)} ${y(0.4)}, ${x(0.22)} ${y(0.39)}`,
    `C ${x(0.26)} ${y(0.2)}, ${x(0.42)} ${y(0.08)}, ${x(0.58)} ${y(0.12)}`,
    `C ${x(0.71)} ${y(0.15)}, ${x(0.8)} ${y(0.25)}, ${x(0.82)} ${y(0.38)}`,
    `C ${x(0.93)} ${y(0.4)}, ${x(0.99)} ${y(0.51)}, ${x(0.98)} ${y(0.64)}`,
    `C ${x(0.97)} ${y(0.78)}, ${x(0.88)} ${y(0.88)}, ${x(0.75)} ${y(0.88)}`,
    'Z',
  ].join(' ');
}

function buildCylinderBodyPath(
  width: number,
  height: number,
  pad = 2
): {
  bodyPath: string;
  rx: number;
  ry: number;
  cx: number;
  topCy: number;
} {
  const w = Math.max(24, width - pad * 2);
  const h = Math.max(24, height - pad * 2);
  const rx = w / 2;
  const ry = clamp(Math.round(h * 0.13), 8, 18);
  const cx = pad + rx;
  const topCy = pad + ry;
  const bottomCy = pad + h - ry;
  const left = pad;
  const right = pad + w;

  const bodyPath = [
    `M ${left} ${topCy}`,
    `A ${rx} ${ry} 0 0 1 ${right} ${topCy}`,
    `L ${right} ${bottomCy}`,
    `A ${rx} ${ry} 0 0 1 ${left} ${bottomCy}`,
    'Z',
  ].join(' ');

  return { bodyPath, rx, ry, cx, topCy };
}

function buildDocumentPath(width: number, height: number, pad = 2): string {
  const left = pad;
  const top = pad;
  const right = Math.max(left + 20, width - pad);
  const w = right - left;
  const waveAmp = clamp(Math.round(height * 0.08), 5, 11);
  const baseBottom = Math.max(top + 20, height - pad - waveAmp);
  const r = 6;

  return [
    `M ${left + r} ${top}`,
    `L ${right - r} ${top}`,
    `Q ${right} ${top} ${right} ${top + r}`,
    `L ${right} ${baseBottom}`,
    `C ${left + w * 0.76} ${baseBottom + waveAmp * 1.45}, ${left + w * 0.62} ${baseBottom + waveAmp * 1.35}, ${left + w * 0.5} ${baseBottom}`,
    `C ${left + w * 0.36} ${baseBottom - waveAmp * 1.35}, ${left + w * 0.2} ${baseBottom - waveAmp * 1.25}, ${left} ${baseBottom}`,
    `L ${left} ${top + r}`,
    `Q ${left} ${top} ${left + r} ${top}`,
    'Z',
  ].join(' ');
}

export function renderNetworkGlyphElements(kind: string): ReactNode {
  switch (kind) {
    case 'network-client':
      return (
        <>
          <rect
            x="6"
            y="7"
            width="36"
            height="23"
            rx="3.5"
            className="knowledge-tldraw-svg__tint"
          />
          <path d="M13 15L17 18.5L13 22" className="knowledge-tldraw-svg__detail" />
          <path d="M20 22H26" className="knowledge-tldraw-svg__detail" />
          <path d="M24 30V36" className="knowledge-tldraw-svg__stroke" />
          <path d="M16 36H32" className="knowledge-tldraw-svg__stroke" />
        </>
      );
    case 'network-server':
      return (
        <>
          {[7, 19, 31].map((y, index) => (
            <g key={y}>
              <rect
                x="7"
                y={y}
                width="34"
                height="9.5"
                rx="2.5"
                className={
                  index === 0 ? 'knowledge-tldraw-svg__tint' : 'knowledge-tldraw-svg__panel'
                }
              />
              <circle cx="13" cy={y + 4.75} r="1.4" className="knowledge-tldraw-svg__solid" />
              <circle cx="18" cy={y + 4.75} r="1.2" className="knowledge-tldraw-svg__solid-soft" />
              <path d={`M25 ${y + 4.75}H36`} className="knowledge-tldraw-svg__detail" />
            </g>
          ))}
        </>
      );
    case 'network-database':
      return (
        <>
          <path
            d="M10 12C10 8.96 16.27 6.5 24 6.5C31.73 6.5 38 8.96 38 12V35C38 38.04 31.73 40.5 24 40.5C16.27 40.5 10 38.04 10 35V12Z"
            className="knowledge-tldraw-svg__tint"
          />
          <ellipse cx="24" cy="12" rx="14" ry="5.5" className="knowledge-tldraw-svg__panel" />
          <path
            d="M10 20C10 23.04 16.27 25.5 24 25.5C31.73 25.5 38 23.04 38 20"
            className="knowledge-tldraw-svg__detail"
          />
          <path
            d="M10 28C10 31.04 16.27 33.5 24 33.5C31.73 33.5 38 31.04 38 28"
            className="knowledge-tldraw-svg__detail"
          />
        </>
      );
    case 'network-router':
      return (
        <>
          <circle cx="24" cy="24" r="16.5" className="knowledge-tldraw-svg__tint" />
          <path
            d="M24 10.5V18.5M21.3 15.8L24 18.5L26.7 15.8"
            className="knowledge-tldraw-svg__detail"
          />
          <path
            d="M24 37.5V29.5M21.3 32.2L24 29.5L26.7 32.2"
            className="knowledge-tldraw-svg__detail"
          />
          <path
            d="M10.5 24H18.5M14.2 21.3L10.5 24L14.2 26.7"
            className="knowledge-tldraw-svg__detail"
          />
          <path
            d="M37.5 24H29.5M33.8 21.3L37.5 24L33.8 26.7"
            className="knowledge-tldraw-svg__detail"
          />
          <circle cx="24" cy="24" r="2.2" className="knowledge-tldraw-svg__solid" />
        </>
      );
    case 'network-switch':
      return (
        <>
          <rect
            x="6"
            y="10"
            width="36"
            height="28"
            rx="4.5"
            className="knowledge-tldraw-svg__tint"
          />
          <path d="M12 18H31M27.5 15L31 18L27.5 21" className="knowledge-tldraw-svg__detail" />
          <path d="M36 25H17M20.5 22L17 25L20.5 28" className="knowledge-tldraw-svg__detail" />
          {[13, 19, 25, 31, 35].map((cx) => (
            <rect
              key={cx}
              x={cx - 1.3}
              y="31.5"
              width="2.6"
              height="2.6"
              rx="0.6"
              className="knowledge-tldraw-svg__solid"
            />
          ))}
        </>
      );
    case 'network-firewall':
      return (
        <>
          <path
            d="M24 6.5L38 11.8V22.8C38 31.4 31.95 38.45 24 41.5C16.05 38.45 10 31.4 10 22.8V11.8L24 6.5Z"
            className="knowledge-tldraw-svg__tint"
          />
          <path d="M11.5 18.5H36.5" className="knowledge-tldraw-svg__detail" />
          <path d="M12.5 25.5H35.5" className="knowledge-tldraw-svg__detail" />
          <path d="M16.5 32.5H31.5" className="knowledge-tldraw-svg__detail" />
          <path
            d="M20 12V18.5M28 12V18.5M24 18.5V25.5M18.5 25.5V32.5M29.5 25.5V32.5"
            className="knowledge-tldraw-svg__detail"
          />
        </>
      );
    case 'network-cloud':
      return (
        <path
          d="M14.5 34.5C9.8 34.5 6.5 31.4 6.8 27C7 23.4 9.7 20.8 13.2 20.5C14.6 14.6 19.8 10.8 25.5 12C29.7 12.9 32.8 16 33.5 20.2C37.4 20.8 40.2 24 40 28C39.8 31.8 36.6 34.5 32.2 34.5H14.5Z"
          className="knowledge-tldraw-svg__tint"
        />
      );
    case 'network-internet':
      return (
        <>
          <circle cx="24" cy="24" r="15.5" className="knowledge-tldraw-svg__tint" />
          <ellipse cx="24" cy="24" rx="7.2" ry="15.5" className="knowledge-tldraw-svg__detail" />
          <path d="M9.5 19H38.5M9.5 29H38.5M24 8.5V39.5" className="knowledge-tldraw-svg__detail" />
        </>
      );
    case 'network-wireless':
      return (
        <>
          <path
            d="M13.5 25.5C9.8 21.8 9.8 15.8 13.5 12.1M34.5 25.5C38.2 21.8 38.2 15.8 34.5 12.1"
            className="knowledge-tldraw-svg__detail"
          />
          <path
            d="M17.8 22.2C15.9 20.3 15.9 17.3 17.8 15.4M30.2 22.2C32.1 20.3 32.1 17.3 30.2 15.4"
            className="knowledge-tldraw-svg__detail"
          />
          <circle cx="24" cy="18.8" r="3" className="knowledge-tldraw-svg__solid" />
          <path d="M24 22V35" className="knowledge-tldraw-svg__stroke" />
          <rect
            x="15"
            y="35"
            width="18"
            height="5"
            rx="2.5"
            className="knowledge-tldraw-svg__tint"
          />
        </>
      );
    case 'network-load-balancer':
      return (
        <>
          <circle cx="11" cy="24" r="4.2" className="knowledge-tldraw-svg__tint" />
          <circle cx="36.5" cy="12.5" r="3.4" className="knowledge-tldraw-svg__panel" />
          <circle cx="36.5" cy="24" r="3.4" className="knowledge-tldraw-svg__panel" />
          <circle cx="36.5" cy="35.5" r="3.4" className="knowledge-tldraw-svg__panel" />
          <path
            d="M15.5 24H21.5M21.5 24C25 24 26.5 12.5 32.2 12.5M21.5 24H32.2M21.5 24C25 24 26.5 35.5 32.2 35.5"
            className="knowledge-tldraw-svg__detail"
          />
          <path
            d="M29.8 10.4L32.5 12.5L29.8 14.6M29.8 21.9L32.5 24L29.8 26.1M29.8 33.4L32.5 35.5L29.8 37.6"
            className="knowledge-tldraw-svg__detail"
          />
        </>
      );
    case 'network-container':
      return (
        <>
          <polygon
            points="24,7 39,15.5 39,32.5 24,41 9,32.5 9,15.5"
            className="knowledge-tldraw-svg__tint"
          />
          <path d="M9 15.5L24 24L39 15.5M24 24V41" className="knowledge-tldraw-svg__detail" />
          <path
            d="M14.5 22.5V31.5M19 25V34M29 25V34M33.5 22.5V31.5"
            className="knowledge-tldraw-svg__detail"
          />
        </>
      );
    case 'network-storage':
      return (
        <>
          <rect
            x="8"
            y="8"
            width="32"
            height="32"
            rx="4.5"
            className="knowledge-tldraw-svg__tint"
          />
          <path d="M8 19H40M8 29.5H40" className="knowledge-tldraw-svg__detail" />
          {[13.5, 24.25, 34.75].map((cy) => (
            <g key={cy}>
              <rect
                x="13"
                y={cy - 1.5}
                width="13"
                height="3"
                rx="1.5"
                className="knowledge-tldraw-svg__solid-soft"
              />
              <circle cx="33.5" cy={cy} r="1.6" className="knowledge-tldraw-svg__solid" />
            </g>
          ))}
        </>
      );
    default:
      return null;
  }
}

export function KnowledgeNetworkGlyphSvg({
  kind,
  className = 'knowledge-tldraw-network-glyph',
}: {
  kind: string;
  className?: string;
}) {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      {renderNetworkGlyphElements(kind)}
    </svg>
  );
}

export function KnowledgeFlowchartSurfaceSvg({
  kind,
  width,
  height,
}: {
  kind: string;
  width: number;
  height: number;
}) {
  const w = Math.max(24, width);
  const h = Math.max(24, height);
  const pad = 1.5;

  switch (kind) {
    case 'terminator': {
      const r = Math.max(8, (Math.min(w, h) - pad * 2) / 2);
      return (
        <svg
          className="knowledge-tldraw-flowchart-border"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <rect
            x={pad}
            y={pad}
            width={w - pad * 2}
            height={h - pad * 2}
            rx={r}
            className="knowledge-tldraw-svg__surface"
          />
        </svg>
      );
    }
    case 'document':
      return (
        <svg
          className="knowledge-tldraw-flowchart-border"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <path d={buildDocumentPath(w, h, pad)} className="knowledge-tldraw-svg__surface" />
        </svg>
      );
    case 'database': {
      const cyl = buildCylinderBodyPath(w, h, pad);
      return (
        <svg
          className="knowledge-tldraw-flowchart-border"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <path d={cyl.bodyPath} className="knowledge-tldraw-svg__surface" />
          <ellipse
            cx={cyl.cx}
            cy={cyl.topCy}
            rx={cyl.rx}
            ry={cyl.ry}
            className="knowledge-tldraw-svg__surface-cap"
          />
        </svg>
      );
    }
    case 'subprocess': {
      const railInset = clamp(Math.round(w * 0.1), 10, 18);
      return (
        <svg
          className="knowledge-tldraw-flowchart-border"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <rect
            x={pad}
            y={pad}
            width={w - pad * 2}
            height={h - pad * 2}
            rx="6"
            className="knowledge-tldraw-svg__surface"
          />
          <line
            x1={railInset}
            y1={pad}
            x2={railInset}
            y2={h - pad}
            className="knowledge-tldraw-svg__stroke"
          />
          <line
            x1={w - railInset}
            y1={pad}
            x2={w - railInset}
            y2={h - pad}
            className="knowledge-tldraw-svg__stroke"
          />
        </svg>
      );
    }
    case 'process':
    default:
      return (
        <svg
          className="knowledge-tldraw-flowchart-border"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <rect
            x={pad}
            y={pad}
            width={w - pad * 2}
            height={h - pad * 2}
            rx="8"
            className="knowledge-tldraw-svg__surface"
          />
        </svg>
      );
  }
}

export function KnowledgeDiagramSurfaceSvg({
  kind,
  width,
  height,
}: {
  kind: string;
  width: number;
  height: number;
}) {
  const w = Math.max(24, width);
  const h = Math.max(24, height);
  const pad = 1.5;

  switch (kind) {
    case 'uml-actor':
      return null;
    case 'uml-use-case':
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <ellipse
            cx={w / 2}
            cy={h / 2}
            rx={Math.max(8, w / 2 - pad)}
            ry={Math.max(8, h / 2 - pad)}
            className="knowledge-tldraw-svg__surface"
          />
        </svg>
      );
    case 'uml-package': {
      const tabW = clamp(Math.round(w * 0.44), 52, 110);
      const tabH = clamp(Math.round(h * 0.2), 18, 26);
      const r = 4;
      const bodyTop = pad + tabH;
      const right = w - pad;
      const bottom = h - pad;
      const tabPath = [
        `M ${pad} ${bodyTop}`,
        `L ${pad} ${pad + r}`,
        `Q ${pad} ${pad} ${pad + r} ${pad}`,
        `L ${pad + tabW - r - 4} ${pad}`,
        `Q ${pad + tabW - 2} ${pad} ${pad + tabW} ${pad + r}`,
        `L ${pad + tabW + 5} ${bodyTop}`,
        'Z',
      ].join(' ');
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <path d={tabPath} className="knowledge-tldraw-svg__surface-cap" />
          <rect
            x={pad}
            y={bodyTop}
            width={right - pad}
            height={Math.max(16, bottom - bodyTop)}
            rx={r}
            className="knowledge-tldraw-svg__surface"
          />
        </svg>
      );
    }
    case 'uml-note': {
      const fold = clamp(Math.round(Math.min(w, h) * 0.18), 14, 22);
      const right = w - pad;
      const bottom = h - pad;
      const bodyPath = [
        `M ${pad + 4} ${pad}`,
        `L ${right - fold} ${pad}`,
        `L ${right} ${pad + fold}`,
        `L ${right} ${bottom - 4}`,
        `Q ${right} ${bottom} ${right - 4} ${bottom}`,
        `L ${pad + 4} ${bottom}`,
        `Q ${pad} ${bottom} ${pad} ${bottom - 4}`,
        `L ${pad} ${pad + 4}`,
        `Q ${pad} ${pad} ${pad + 4} ${pad}`,
        'Z',
      ].join(' ');
      const flapPath = [
        `M ${right - fold} ${pad}`,
        `L ${right - fold} ${pad + fold}`,
        `L ${right} ${pad + fold}`,
        'Z',
      ].join(' ');
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <path d={bodyPath} className="knowledge-tldraw-svg__surface" />
          <path d={flapPath} className="knowledge-tldraw-svg__surface-flap" />
        </svg>
      );
    }
    case 'uml-component': {
      const iconRight = w - 12;
      const iconTop = 11;
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <rect
            x={pad}
            y={pad}
            width={w - pad * 2}
            height={h - pad * 2}
            rx="6"
            className="knowledge-tldraw-svg__surface"
          />
          <rect
            x={iconRight - 16}
            y={iconTop}
            width="16"
            height="20"
            rx="2"
            className="knowledge-tldraw-svg__surface-cap"
          />
          <rect
            x={iconRight - 20}
            y={iconTop + 4}
            width="8"
            height="4"
            rx="1"
            className="knowledge-tldraw-svg__surface"
          />
          <rect
            x={iconRight - 20}
            y={iconTop + 12}
            width="8"
            height="4"
            rx="1"
            className="knowledge-tldraw-svg__surface"
          />
        </svg>
      );
    }
    case 'uml-node': {
      const depth = clamp(Math.round(Math.min(w, h) * 0.13), 12, 20);
      const frontLeft = pad;
      const frontTop = pad + depth;
      const frontRight = w - pad - depth;
      const frontBottom = h - pad;
      const topFace = `${frontLeft},${frontTop} ${frontLeft + depth},${pad} ${w - pad},${pad} ${frontRight},${frontTop}`;
      const sideFace = `${frontRight},${frontTop} ${w - pad},${pad} ${w - pad},${frontBottom - depth} ${frontRight},${frontBottom}`;
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <polygon points={topFace} className="knowledge-tldraw-svg__surface-cap" />
          <polygon points={sideFace} className="knowledge-tldraw-svg__surface-flap" />
          <rect
            x={frontLeft}
            y={frontTop}
            width={Math.max(16, frontRight - frontLeft)}
            height={Math.max(16, frontBottom - frontTop)}
            className="knowledge-tldraw-svg__surface"
          />
        </svg>
      );
    }
    case 'uml-state': {
      const r = clamp(Math.round(Math.min(w, h) * 0.24), 14, 24);
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <rect
            x={pad}
            y={pad}
            width={w - pad * 2}
            height={h - pad * 2}
            rx={r}
            className="knowledge-tldraw-svg__surface"
          />
        </svg>
      );
    }
    case 'uml-initial': {
      const radius = Math.max(8, Math.min(w, h) * 0.34);
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <circle cx={w / 2} cy={h / 2} r={radius + 4} className="knowledge-tldraw-svg__halo" />
          <circle cx={w / 2} cy={h / 2} r={radius} className="knowledge-tldraw-svg__solid" />
        </svg>
      );
    }
    case 'uml-final': {
      const outerRadius = Math.max(10, Math.min(w, h) * 0.38);
      const innerRadius = Math.max(5, outerRadius * 0.56);
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <circle cx={w / 2} cy={h / 2} r={outerRadius} className="knowledge-tldraw-svg__surface" />
          <circle cx={w / 2} cy={h / 2} r={innerRadius} className="knowledge-tldraw-svg__solid" />
        </svg>
      );
    }
    case 'cylinder':
    case 'network-database': {
      const cyl = buildCylinderBodyPath(w, h, pad);
      const band1Y = cyl.topCy + (h - pad * 2 - cyl.ry * 2) * 0.32;
      const band2Y = cyl.topCy + (h - pad * 2 - cyl.ry * 2) * 0.64;
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <path d={cyl.bodyPath} className="knowledge-tldraw-svg__surface" />
          <ellipse
            cx={cyl.cx}
            cy={cyl.topCy}
            rx={cyl.rx}
            ry={cyl.ry}
            className="knowledge-tldraw-svg__surface-cap"
          />
          {kind === 'network-database' && (
            <>
              <path
                d={`M ${pad} ${band1Y} A ${cyl.rx} ${cyl.ry * 0.85} 0 0 0 ${w - pad} ${band1Y}`}
                className="knowledge-tldraw-svg__seam"
              />
              <path
                d={`M ${pad} ${band2Y} A ${cyl.rx} ${cyl.ry * 0.85} 0 0 0 ${w - pad} ${band2Y}`}
                className="knowledge-tldraw-svg__seam"
              />
            </>
          )}
        </svg>
      );
    }
    case 'network-cloud':
    case 'network-internet':
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <path d={buildCloudPath(w, h, pad)} className="knowledge-tldraw-svg__surface" />
        </svg>
      );
    case 'network-router':
    case 'network-switch': {
      const inset = clamp(Math.round(w * 0.14), 14, 26);
      const points = [
        `${inset},${pad}`,
        `${w - inset},${pad}`,
        `${w - pad},${h / 2}`,
        `${w - inset},${h - pad}`,
        `${inset},${h - pad}`,
        `${pad},${h / 2}`,
      ].join(' ');
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <polygon points={points} className="knowledge-tldraw-svg__surface" />
        </svg>
      );
    }
    default: {
      const radius = isKnowledgeNetworkKind(kind) ? 10 : 6;
      return (
        <svg
          className="knowledge-tldraw-diagram-surface"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          <rect
            x={pad}
            y={pad}
            width={w - pad * 2}
            height={h - pad * 2}
            rx={radius}
            className="knowledge-tldraw-svg__surface"
          />
        </svg>
      );
    }
  }
}

export function KnowledgeUmlActorSvg() {
  return (
    <svg
      className="knowledge-tldraw-actor-svg"
      viewBox="0 0 64 76"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="32" cy="14" r="9.5" className="knowledge-tldraw-svg__surface" />
      <path
        d="M32 23.5V48M14 33.5H50M32 48L17 69M32 48L47 69"
        className="knowledge-tldraw-svg__stroke"
      />
    </svg>
  );
}

export function KnowledgeToolThumbnailSvg({ kind }: { kind: string }) {
  if (isKnowledgeNetworkKind(kind)) {
    return (
      <svg
        className="knowledge-tldraw-tool__svg"
        viewBox="0 0 48 48"
        aria-hidden="true"
        focusable="false"
      >
        {renderNetworkGlyphElements(kind)}
      </svg>
    );
  }

  return (
    <svg
      className="knowledge-tldraw-tool__svg"
      viewBox="0 0 40 32"
      aria-hidden="true"
      focusable="false"
    >
      {renderStandardToolThumbnail(kind)}
    </svg>
  );
}

function renderStandardToolThumbnail(kind: string): ReactNode {
  switch (kind) {
    case 'markdown':
      return (
        <>
          <rect x="4" y="4" width="32" height="24" rx="4" className="knowledge-tldraw-svg__tint" />
          <path d="M11 21V11L15.5 17L20 11V21" className="knowledge-tldraw-svg__detail" />
          <path
            d="M26.5 11.5V20.5M23.5 17.5L26.5 20.5L29.5 17.5"
            className="knowledge-tldraw-svg__detail"
          />
        </>
      );
    case 'code':
      return (
        <>
          <rect x="4" y="4" width="32" height="24" rx="4" className="knowledge-tldraw-svg__tint" />
          <path
            d="M15 11.5L10.5 16L15 20.5M25 11.5L29.5 16L25 20.5M21.5 10.5L18.5 21.5"
            className="knowledge-tldraw-svg__detail"
          />
        </>
      );
    case 'rich-text':
      return (
        <>
          <rect x="4" y="4" width="32" height="24" rx="4" className="knowledge-tldraw-svg__tint" />
          <path d="M10 11H22M16 11V21M24 15H30M24 20H29" className="knowledge-tldraw-svg__detail" />
        </>
      );
    case 'page':
      return (
        <>
          <path d="M9 4H24L31 11V28H9V4Z" className="knowledge-tldraw-svg__tint" />
          <path d="M24 4V11H31M14 16H26M14 21H23" className="knowledge-tldraw-svg__detail" />
        </>
      );
    case 'todo':
      return (
        <>
          <rect x="4" y="4" width="32" height="24" rx="4" className="knowledge-tldraw-svg__tint" />
          <path
            d="M10.5 13L13 15.5L17.5 11M21 13.5H29.5M11 20.5H16M21 20.5H29.5"
            className="knowledge-tldraw-svg__detail"
          />
        </>
      );
    case 'asset':
      return (
        <>
          <rect x="4" y="4" width="32" height="24" rx="4" className="knowledge-tldraw-svg__tint" />
          <circle cx="13.5" cy="12" r="2.2" className="knowledge-tldraw-svg__solid" />
          <path
            d="M8 24L16 16.5L21.5 21.5L25.5 18L32 24"
            className="knowledge-tldraw-svg__detail"
          />
        </>
      );
    case 'terminator':
      return (
        <rect x="4" y="7" width="32" height="18" rx="9" className="knowledge-tldraw-svg__tint" />
      );
    case 'process':
    case 'rectangle':
      return (
        <rect x="5" y="6" width="30" height="20" rx="3" className="knowledge-tldraw-svg__tint" />
      );
    case 'decision':
    case 'diamond':
      return <polygon points="20,4 35,16 20,28 5,16" className="knowledge-tldraw-svg__tint" />;
    case 'input-output':
    case 'parallelogram':
      return <polygon points="10,6 35,6 30,26 5,26" className="knowledge-tldraw-svg__tint" />;
    case 'document':
      return (
        <path
          d="M6 6H34V22.5C29 26.5 24 26.5 20 23C16 19.5 11 19.5 6 23V6Z"
          className="knowledge-tldraw-svg__tint"
        />
      );
    case 'database':
    case 'cylinder':
      return (
        <>
          <path
            d="M8 9.5C8 6.8 13.4 4.8 20 4.8C26.6 4.8 32 6.8 32 9.5V22.5C32 25.2 26.6 27.2 20 27.2C13.4 27.2 8 25.2 8 22.5V9.5Z"
            className="knowledge-tldraw-svg__tint"
          />
          <ellipse cx="20" cy="9.5" rx="12" ry="4.5" className="knowledge-tldraw-svg__panel" />
        </>
      );
    case 'subprocess':
      return (
        <>
          <rect x="5" y="6" width="30" height="20" rx="3" className="knowledge-tldraw-svg__tint" />
          <path d="M10.5 6V26M29.5 6V26" className="knowledge-tldraw-svg__detail" />
        </>
      );
    case 'uml-class':
    case 'uml-interface':
    case 'uml-abstract-class':
      return (
        <>
          <rect x="5" y="4" width="30" height="24" rx="3" className="knowledge-tldraw-svg__tint" />
          <path d="M5 12H35M5 20H35" className="knowledge-tldraw-svg__detail" />
          {kind === 'uml-interface' && (
            <circle cx="20" cy="8" r="1.8" className="knowledge-tldraw-svg__solid" />
          )}
          {kind === 'uml-abstract-class' && (
            <path d="M14 8H26" className="knowledge-tldraw-svg__detail" />
          )}
        </>
      );
    case 'uml-actor':
      return (
        <>
          <circle cx="20" cy="8.5" r="4" className="knowledge-tldraw-svg__tint" />
          <path
            d="M20 12.5V21.5M12 16H28M20 21.5L13.5 28.5M20 21.5L26.5 28.5"
            className="knowledge-tldraw-svg__detail"
          />
        </>
      );
    case 'uml-use-case':
    case 'ellipse':
      return <ellipse cx="20" cy="16" rx="15" ry="9.5" className="knowledge-tldraw-svg__tint" />;
    case 'uml-package':
      return (
        <>
          <path
            d="M5 10V6.5C5 5.7 5.7 5 6.5 5H17L19.5 10H5Z"
            className="knowledge-tldraw-svg__panel"
          />
          <rect
            x="5"
            y="10"
            width="30"
            height="17"
            rx="2.5"
            className="knowledge-tldraw-svg__tint"
          />
        </>
      );
    case 'uml-note':
      return (
        <>
          <path d="M7 4H27L33 10V28H7V4Z" className="knowledge-tldraw-svg__tint" />
          <path d="M27 4V10H33" className="knowledge-tldraw-svg__panel" />
          <path d="M12 15H26M12 20H23" className="knowledge-tldraw-svg__detail" />
        </>
      );
    case 'uml-component':
      return (
        <>
          <rect x="6" y="5" width="28" height="22" rx="3" className="knowledge-tldraw-svg__tint" />
          <rect
            x="3"
            y="9.5"
            width="7"
            height="4.2"
            rx="1"
            className="knowledge-tldraw-svg__panel"
          />
          <rect
            x="3"
            y="17.5"
            width="7"
            height="4.2"
            rx="1"
            className="knowledge-tldraw-svg__panel"
          />
        </>
      );
    case 'uml-node':
      return (
        <>
          <polygon points="6,11 12,5 34,5 28,11" className="knowledge-tldraw-svg__panel" />
          <polygon points="28,11 34,5 34,21 28,27" className="knowledge-tldraw-svg__tint" />
          <rect x="6" y="11" width="22" height="16" className="knowledge-tldraw-svg__tint" />
        </>
      );
    case 'uml-state':
      return (
        <rect x="5" y="6" width="30" height="20" rx="8" className="knowledge-tldraw-svg__tint" />
      );
    case 'uml-initial':
      return <circle cx="20" cy="16" r="8" className="knowledge-tldraw-svg__solid" />;
    case 'uml-final':
      return (
        <>
          <circle cx="20" cy="16" r="9.5" className="knowledge-tldraw-svg__tint" />
          <circle cx="20" cy="16" r="5" className="knowledge-tldraw-svg__solid" />
        </>
      );
    case 'arrow':
      return (
        <>
          <path d="M6 16H33" className="knowledge-tldraw-svg__detail" />
          <path d="M27.5 11L33.5 16L27.5 21" className="knowledge-tldraw-svg__detail" />
        </>
      );
    case 'arrow-dashed':
      return (
        <>
          <path d="M6 16H32" strokeDasharray="4 3" className="knowledge-tldraw-svg__detail" />
          <path d="M27.5 11L33.5 16L27.5 21" className="knowledge-tldraw-svg__detail" />
        </>
      );
    case 'arrow-triangle':
      return (
        <>
          <path d="M6 16H26" className="knowledge-tldraw-svg__detail" />
          <polygon points="26,10.5 34.5,16 26,21.5" className="knowledge-tldraw-svg__panel" />
        </>
      );
    case 'arrow-triangle-dashed':
      return (
        <>
          <path d="M6 16H26" strokeDasharray="4 3" className="knowledge-tldraw-svg__detail" />
          <polygon points="26,10.5 34.5,16 26,21.5" className="knowledge-tldraw-svg__panel" />
        </>
      );
    case 'arrow-diamond':
      return (
        <>
          <path d="M6 16H24.5" className="knowledge-tldraw-svg__detail" />
          <polygon
            points="24,16 29.5,11.5 35,16 29.5,20.5"
            className="knowledge-tldraw-svg__solid"
          />
        </>
      );
    case 'line':
      return <path d="M6 23L34 9" className="knowledge-tldraw-svg__detail" />;
    case 'triangle':
      return <polygon points="20,5 34,27 6,27" className="knowledge-tldraw-svg__tint" />;
    case 'hexagon':
      return (
        <polygon points="12,5 28,5 35,16 28,27 12,27 5,16" className="knowledge-tldraw-svg__tint" />
      );
    case 'pentagon':
      return (
        <polygon
          points="20,4.5 34,14 28.5,27.5 11.5,27.5 6,14"
          className="knowledge-tldraw-svg__tint"
        />
      );
    case 'star':
      return (
        <polygon
          points="20,4 23.8,12.2 32.8,13.2 26,19.3 27.9,28 20,23.5 12.1,28 14,19.3 7.2,13.2 16.2,12.2"
          className="knowledge-tldraw-svg__tint"
        />
      );
    case 'cloud':
      return (
        <path
          d="M12.5 25.5C8.5 25.5 5.8 23 6 19.5C6.2 16.6 8.4 14.5 11.3 14.2C12.5 9.6 16.8 6.6 21.6 7.6C25.1 8.3 27.7 10.8 28.3 14.1C31.5 14.6 33.8 17.1 33.6 20.3C33.4 23.4 30.8 25.5 27.2 25.5H12.5Z"
          className="knowledge-tldraw-svg__tint"
        />
      );
    case 'trapezoid':
      return <polygon points="11,6 29,6 35,26 5,26" className="knowledge-tldraw-svg__tint" />;
    default:
      return (
        <rect x="6" y="6" width="28" height="20" rx="3" className="knowledge-tldraw-svg__tint" />
      );
  }
}

export function KnowledgeLayoutActionIconSvg({ actionId }: { actionId: string }) {
  return (
    <svg
      className="knowledge-tldraw-layout-action__svg"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      aria-hidden="true"
    >
      {renderLayoutActionPath(actionId)}
    </svg>
  );
}

function renderLayoutActionPath(actionId: string): ReactNode {
  switch (actionId) {
    case 'align-left':
      return (
        <>
          <path d="M2.5 2.5V13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="4.5" y="4" width="8.5" height="3" rx="1" fill="currentColor" opacity="0.85" />
          <rect x="4.5" y="9" width="5.5" height="3" rx="1" fill="currentColor" opacity="0.55" />
        </>
      );
    case 'align-center-x':
      return (
        <>
          <path d="M8 2V14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <rect x="3" y="4" width="10" height="3" rx="1" fill="currentColor" opacity="0.85" />
          <rect x="4.75" y="9" width="6.5" height="3" rx="1" fill="currentColor" opacity="0.55" />
        </>
      );
    case 'align-right':
      return (
        <>
          <path d="M13.5 2.5V13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="3" y="4" width="8.5" height="3" rx="1" fill="currentColor" opacity="0.85" />
          <rect x="6" y="9" width="5.5" height="3" rx="1" fill="currentColor" opacity="0.55" />
        </>
      );
    case 'align-top':
      return (
        <>
          <path d="M2.5 2.5H13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="4" y="4.5" width="3" height="8.5" rx="1" fill="currentColor" opacity="0.85" />
          <rect x="9" y="4.5" width="3" height="5.5" rx="1" fill="currentColor" opacity="0.55" />
        </>
      );
    case 'align-center-y':
      return (
        <>
          <path d="M2 8H14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor" opacity="0.85" />
          <rect x="9" y="4.75" width="3" height="6.5" rx="1" fill="currentColor" opacity="0.55" />
        </>
      );
    case 'align-bottom':
      return (
        <>
          <path d="M2.5 13.5H13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="4" y="3" width="3" height="8.5" rx="1" fill="currentColor" opacity="0.85" />
          <rect x="9" y="6" width="3" height="5.5" rx="1" fill="currentColor" opacity="0.55" />
        </>
      );
    case 'distribute-horizontal':
      return (
        <>
          <path
            d="M2 2.5V13.5M14 2.5V13.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <rect x="4.5" y="4.5" width="2.5" height="7" rx="0.8" fill="currentColor" opacity="0.8" />
          <rect x="9" y="4.5" width="2.5" height="7" rx="0.8" fill="currentColor" opacity="0.8" />
        </>
      );
    case 'distribute-vertical':
    default:
      return (
        <>
          <path
            d="M2.5 2H13.5M2.5 14H13.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <rect x="4.5" y="4.5" width="7" height="2.5" rx="0.8" fill="currentColor" opacity="0.8" />
          <rect x="4.5" y="9" width="7" height="2.5" rx="0.8" fill="currentColor" opacity="0.8" />
        </>
      );
  }
}
