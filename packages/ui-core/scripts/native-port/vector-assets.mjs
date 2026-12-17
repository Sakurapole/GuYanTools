import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { lowerPath } from './vector-path.mjs';

export const iconView = 16;
export const iconStroke = 1.6;
const legacy = {
  '+': 'M3 8H13 M8 3V13',
  '-': 'M3 8H13',
  check: 'M2 8L6 12L14 4',
  close: 'M3 3L13 13 M13 3L3 13',
  'arrow-right': 'M2 8H14 M9 3L14 8L9 13',
};

// This is deliberately not an XML loader. Accept only the two reviewed asset
// layouts, in full; no extra attributes, transforms, references or child nodes.
const outline =
  /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="([1-9]\d*)" height="\1" viewBox="0 0 \1 \1" fill="none" stroke="black" stroke-width="(\d+(?:\.\d+)?)" stroke-linecap="round" stroke-linejoin="round">\s*<path d="([^"]+)"\s*\/>\s*<\/svg>\s*$/;
const foreground =
  /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 32 32">\s*<rect width="32" height="32" rx="6" fill="#[\da-f]{6}" \/>\s*<path d="([^"]+)" fill="#[\da-f]{6}" \/>\s*<\/svg>\s*$/;
const maxBytes = 8192;

export function importIcon(svg, variant) {
  assert.ok(typeof svg === 'string' && svg.length <= maxBytes, 'invalid SVG asset size');
  if (variant === 'foreground') {
    const match = foreground.exec(svg);
    assert.ok(match, 'unsupported SVG foreground');
    return lowerPath({ d: match[1], view: 32, fill: true });
  }
  const match = outline.exec(svg);
  assert.ok(
    match && Number(match[2]) > 0 && (variant === 'outline' || variant === 'solid'),
    'unsupported SVG outline'
  );
  return lowerPath({
    d: match[3],
    view: Number(match[1]),
    stroke: Number(match[2]),
    fill: variant === 'solid',
  });
}

function asset(relative, variant) {
  const file = new URL(relative, import.meta.url);
  const stat = statSync(file);
  assert.ok(stat.isFile() && stat.size <= maxBytes, `invalid icon file: ${relative}`);
  return importIcon(readFileSync(file, 'utf8'), variant);
}

// No gallery key or path supplied by the renderer participates in file lookup.
export function vectorRegistry() {
  const entries = Object.entries(legacy).map(([id, d]) => [
    id,
    lowerPath({ d, view: iconView, stroke: iconStroke }),
  ]);
  entries.push(
    ['moon', asset('./vector-icons/moon.svg', 'solid')],
    ['folder', asset('./vector-icons/folder.svg', 'outline')],
    ['align-left', asset('../../../ui-storybook/public/favicon.svg', 'foreground')]
  );
  const seen = new Set();
  return entries.map(([id, geometry]) => {
    assert.ok(/^(?:[+-]|[a-z][a-z-]{0,31})$/.test(id) && !seen.has(id), 'invalid vector key');
    seen.add(id);
    return { id, ...geometry };
  });
}
