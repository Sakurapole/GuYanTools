import { rustNumber as num } from './foundation.mjs';
import { iconStroke, iconView, vectorRegistry } from './vector-assets.mjs';

// Only serialize validated vertices. No XML, attributes, or original path text
// are copied from an asset into a Slint, Rust or JavaScript string literal.
function commands(paths) {
  return paths
    .map(
      ({ points, closed }) => 'M' + points.map((p) => p.join(' ')).join(' L') + (closed ? 'Z' : '')
    )
    .join(' ');
}

// The gallery and the isolated component probe both load this module directly.
export function emitWebVectors(header) {
  const data = vectorRegistry().map(
    ({ id, paths, view, stroke, fill }) =>
      `  '${id}': { view: ${view}, stroke: ${stroke}, fill: ${fill}, d: '${commands(paths)}' },`
  );
  return `${header}export const iconView = ${iconView};
export const iconStroke = ${iconStroke};

// prettier-ignore
const data = {
${data.join('\n')}
};
export const icons = Object.freeze(
  Object.fromEntries(Object.entries(data).map(([id, { d }]) => [id, d]))
);

export function iconElement(key) {
  if (typeof key !== 'string' || !Object.hasOwn(data, key)) return null;
  const { view, stroke, fill, d } = data[key];
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 ' + view + ' ' + view);
  svg.setAttribute('width', iconView);
  svg.setAttribute('height', iconView);
  svg.setAttribute('fill', fill ? 'currentColor' : 'none');
  svg.setAttribute('stroke', stroke ? 'currentColor' : 'none');
  svg.setAttribute('stroke-width', stroke);
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
`;
}

function rustContour({ points, closed }) {
  const vertices = points.map(([x, y]) => `(${num(x)},${num(y)})`);
  if (closed && vertices.at(-1) !== vertices[0]) vertices.push(vertices[0]);
  return `&[${vertices.join(',')}]`;
}

function slintPath({ id, paths, view, stroke, fill }) {
  return `    if root.name == "${id}": Path {
        width: parent.width; height: parent.height;
        viewbox-width: ${view}; viewbox-height: ${view};
        commands: "${commands(paths)}";
        fill: ${fill ? 'root.ink' : 'transparent'};
        stroke: ${stroke ? 'root.ink' : 'transparent'};
        stroke-width: self.width * ${stroke} / ${view};
        stroke-line-cap: round; stroke-line-join: round;
    }`;
}

export function emitVectors(header) {
  const icons = vectorRegistry();
  const arms = icons.map(
    ({ id, paths, view, stroke, fill }) =>
      `"${id}"=>Some(Icon{view:${num(view)},stroke:${num(stroke)},fill:${fill},paths:&[${paths.map(rustContour).join(',')}]}),`
  );
  const rust = `${header}pub struct Icon {
    pub view: f32,
    pub stroke: f32,
    pub fill: bool,
    pub paths: &'static [&'static [(f32, f32)]],
}
pub fn icon(name: &str) -> Option<Icon> {
  match name {
    ${arms.join('\n    ')}
    _=>None
  }
}`;
  const slint = `${header}export component VectorIcon inherits Rectangle {
    in property <string> name;
    in property <color> ink;
    private property <bool> known: ${icons.map(({ id }) => `root.name == "${id}"`).join(' ||\n        ')};
${icons.map(slintPath).join('\n')}
    if !root.known: Text {
        text: root.name; font-size: parent.height; color: root.ink;
        horizontal-alignment: center; vertical-alignment: center;
    }
}
`;
  return { slint, gpui: rust, wgpu: rust };
}
