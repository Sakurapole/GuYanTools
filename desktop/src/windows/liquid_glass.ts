// Each map is stretched over a surface's own backdrop by feImage. Share three
// aspect ratios per window instead of rasterizing every time a panel resizes.
const LENSES = [
  { name: 'panel', width: 240, height: 160, rim: 24, scale: 40 },
  { name: 'rail', width: 96, height: 256, rim: 15, scale: 24 },
  { name: 'bar', width: 384, height: 40, rim: 9, scale: 12 },
] as const;

const SVG_NS = 'http://www.w3.org/2000/svg';
const FILTERS_ID = 'gt-liquid-glass-filters';

// Red/green encode a signed vector towards the interior. Near a rounded corner
// the vector follows the normal of the arc. At the centre 128 is neutral.
export function fillLensMap(pixels: Uint8ClampedArray, width: number, height: number, rim: number) {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  let index = 0;
  for (let y = 0; y < height; y++) {
    const dy = halfHeight - y - 0.5;
    const edgeY = Math.max(0, Math.abs(dy) - halfHeight + rim);
    for (let x = 0; x < width; x++) {
      const dx = halfWidth - x - 0.5;
      const edgeX = Math.max(0, Math.abs(dx) - halfWidth + rim);
      const distance = Math.sqrt(edgeX * edgeX + edgeY * edgeY);
      const bend = Math.min(1, distance / rim) ** 2;
      const strength = distance ? (116 * bend) / distance : 0;
      pixels[index++] = 127.5 + Math.sign(dx) * edgeX * strength + (dx / halfWidth) * 6;
      pixels[index++] = 127.5 + Math.sign(dy) * edgeY * strength + (dy / halfHeight) * 6;
      pixels[index++] = 128;
      pixels[index++] = 255;
    }
  }
}

function svgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number>
) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value));
  }
  return element;
}

function createLens({ name, width, height, rim, scale }: (typeof LENSES)[number]) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return;
  const map = context.createImageData(width, height);
  fillLensMap(map.data, width, height, rim);
  context.putImageData(map, 0, 0);

  const bounds = { x: 0, y: 0, width: '100%', height: '100%' };
  const filter = svgElement('filter', {
    ...bounds,
    id: `gt-liquid-${name}`,
    'color-interpolation-filters': 'sRGB',
  });
  filter.append(
    // Let feImage use the filter region. An explicit 100% image viewport
    // resolves against the zero-sized SVG in Chromium and offsets every pixel.
    svgElement('feImage', {
      href: canvas.toDataURL(),
      preserveAspectRatio: 'none',
      result: 'lens',
    })
  );

  // Keep narrow toolbars and navigation rails on a single displacement pass.
  const displace = (amount: number) =>
    svgElement('feDisplacementMap', {
      in: 'SourceGraphic',
      in2: 'lens',
      xChannelSelector: 'R',
      yChannelSelector: 'G',
      scale: amount,
    });
  if (name !== 'panel') {
    filter.append(displace(scale));
    return filter;
  }

  // Slightly different focal lengths split the colours only at the rim.
  for (const [channel, factor, rgb] of [
    ['red', 1.09, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0'],
    ['green', 1, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0'],
    ['blue', 0.91, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0'],
  ] as const) {
    filter.append(
      displace(scale * factor),
      svgElement('feColorMatrix', { values: `${rgb}  0 0 0 1 0`, result: channel })
    );
  }
  filter.append(
    svgElement('feBlend', { in: 'red', in2: 'green', mode: 'screen', result: 'rg' }),
    svgElement('feBlend', { in: 'rg', in2: 'blue', mode: 'screen' })
  );
  return filter;
}

export function setLiquidGlassLenses(enabled: boolean) {
  const existing = document.getElementById(FILTERS_ID);
  const root = document.documentElement;
  if (!enabled) {
    root.removeAttribute('data-glass-lenses');
    existing?.remove();
    return;
  }
  if (
    existing ||
    !document.body ||
    typeof SVGFEImageElement === 'undefined' ||
    typeof SVGFEDisplacementMapElement === 'undefined' ||
    !CSS.supports('backdrop-filter', 'url("#gt-liquid-panel")')
  )
    return;

  const svg = svgElement('svg', { id: FILTERS_ID, width: 0, height: 0, 'aria-hidden': 'true' });
  svg.style.cssText = 'position:absolute;pointer-events:none;overflow:hidden';
  const defs = svgElement('defs', {});
  for (const lens of LENSES) {
    const filter = createLens(lens);
    if (!filter) return;
    defs.append(filter);
  }
  svg.append(defs);
  document.body.append(svg);
  root.setAttribute('data-glass-lenses', '');
}
