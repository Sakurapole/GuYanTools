import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDocument } from '@stencil/core/mock-doc';
import { header } from './emit.mjs';
import { emitVectors, emitWebVectors } from './emit-vectors.mjs';
import { importIcon, vectorRegistry } from './vector-assets.mjs';
import { lowerPath } from './vector-path.mjs';
import { iconElement, icons } from './vectors.mjs';

const read = (file) =>
  readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const path = (d, options) => lowerPath({ d, view: 16, stroke: 1, ...options });
const points = (d) => path(d).paths[0].points;

test('relative and repeated commands use the previous endpoint; Z resets the cursor', () => {
  const relative = path('m2,8 1-2h1v2c1-4 3-4 4 0q2 4 4 0a2 2 0 01-4 0z m3 2v1');
  const absolute = path('M2 8L3 6H4V8C5 4 7 4 8 8Q10 12 12 8A2 2 0 0 1 8 8Z M5 10V11');
  assert.deepEqual(relative, absolute);
  assert.deepEqual(
    relative.paths.map((p) => p.closed),
    [true, false]
  );
  assert.deepEqual(path('M2 2h5v5z l1 2').paths[1].points, [
    [2, 2],
    [3, 4],
  ]);
  assert.deepEqual(points('M.5 .5 1e1,2. v+1 2'), [
    [0.5, 0.5],
    [10, 2],
    [10, 3],
    [10, 5],
  ]);
});

test('cubic and quadratic curves preserve endpoints and bow away from the chord', () => {
  const cubic = points('M2 8 C2 4 14 4 14 8');
  const quad = points('M2 8 Q8 14 14 8');
  assert.ok(Math.abs(Math.min(...cubic.map((p) => p[1])) - 5) < 0.04);
  assert.ok(Math.abs(Math.max(...quad.map((p) => p[1])) - 11) < 0.04);
  for (const line of [cubic, quad]) {
    assert.deepEqual(line[0], [2, 8]);
    assert.deepEqual(line.at(-1), [14, 8]);
    assert.ok(line.length > 3 && line.flat().every(Number.isFinite));
  }
});

test('ellipse rotation, sweep, radius correction and compact arc flags', () => {
  const upper = points('M4 8a4 4 0 018 0');
  assert.deepEqual(upper, points('M4 8A1 1 0 0 1 12 8'));
  assert.ok(upper.some(([, y]) => y < 4.05));
  assert.ok(points('M4 8A4 4 0 0 0 12 8').some(([, y]) => y > 11.95));
  assert.deepEqual(points('M6 8A4 2 90 0 1 10 8'), points('M6 8A2 4 0 0 1 10 8'));
  assert.deepEqual(points('M2 2A0 4 0 0 0 6 2'), [
    [2, 2],
    [6, 2],
  ]);
  assert.ok(points('M6 8A3 3 0 1 1 10 8').length > points('M6 8A3 3 0 0 1 10 8').length);
});

test('bounds include control points, stroke radius and unsampled arc extrema', () => {
  for (const d of [
    'M0 4H3',
    'M3 4l-4 0',
    'M3 4v12',
    'M2 8C2 40 4 5 9 8',
    'M2 8Q-1 8 14 8',
    'M3 5.499A5 5 0 0 1 13 5.499',
  ]) {
    assert.throws(() => path(d), /viewBox/, d);
  }
  assert.doesNotThrow(() => path('M3 5.5A5 5 0 0 1 13 5.5'));
  const { paths } = path('M0 0H16V16', { stroke: 0, fill: true });
  assert.equal(paths[0].closed, false);
});

test('malformed tokens, invalid paint, degenerate and non-finite input fail closed', () => {
  for (const d of [
    '',
    ' ',
    'L2 2',
    'M2 2',
    'M2 2M2 2H8',
    'M2 2Z',
    'M2 2H4ZZ',
    'M2 2L2 2',
    'M2 2H4Z 1 1',
    'M,2 2H4',
    'M2,,2H4',
    'M2 2H4,',
    'M2 2L,4 4',
    'M2 2H4X3 3',
    'M2 2Q4 4',
    'M2 2C4 4 6 6',
    'M2 2A-2 2 0 1 1 4 4',
    'M2 2A2 2 0 2 1 4 4',
    'M2 2A2 2 0 1 -1 4 4',
    'M2 2A2 2 0 1 1 2 2',
    'M2 2HNaN',
    'M2 2HInfinity',
    'M2 2H1e309',
    'M2 2h1e-999',
    'M2 2H4;',
    'M2 2H4\u0000',
    'M2 2H4<script/>',
  ]) {
    assert.throws(() => path(d), assert.AssertionError, d);
  }
  for (const n of [NaN, Infinity, -Infinity, -1, 0, '1', null]) {
    assert.throws(() => path('M2 2H5', { view: n }), /viewBox/);
    assert.throws(() => path('M2 2H5', { stroke: n }), /stroke/);
  }
  assert.throws(() => path('M2 2H5', { fill: 'url(x)' }), /fill/);
  assert.throws(() => path('M2 2H5', { fill: true, stroke: 0 }), /fill/);
});

test('bounded source, contours, implicit segments and post-flattening vertex count', () => {
  assert.throws(() => path('M1 1H2' + ' '.repeat(4096)), /length/);
  assert.throws(() => path('M1 1H2'.repeat(17)), /subpath limit/);
  assert.throws(() => path('M1 1h' + '1-1 '.repeat(64)), /command limit/);
  assert.throws(() => path('M1 8' + 'Q8 15 15 8Q8 1 1 8'.repeat(32)), /point limit/);
});

test('trusted SVG import reads geometry, not markup or filenames from icon keys', () => {
  const moon = read('./vector-icons/moon.svg');
  const original = importIcon(moon, 'solid');
  assert.ok(original.fill && original.stroke > 0 && original.paths[0].closed);
  assert.ok(original.paths[0].points.length > 20);
  const changed = importIcon(moon.replace(/d="[^"]+"\//, 'd="M2 2H8V8Z"/'), 'solid');
  assert.deepEqual(changed.paths[0].points, [
    [2, 2],
    [8, 2],
    [8, 8],
  ]);
  for (const unsafe of [
    moon + '<script/>',
    '<!DOCTYPE svg>' + moon,
    ' '.repeat(8193),
    moon.replace('<path ', '<path onload="run()" '),
    moon.replace('<path ', '<path transform="scale(5)" '),
    moon.replace('black', 'url(other.svg)'),
    moon.replace('<path', '<use href="/x"/><path'),
    moon.replace('M20.8', 'M1e999'),
    moon.replace('M20.8', 'M&amp;'),
  ])
    assert.throws(() => importIcon(unsafe, 'solid'), assert.AssertionError);
  const bars = importIcon(read('../../../ui-storybook/public/favicon.svg'), 'foreground');
  assert.ok(
    bars.fill && !bars.stroke && bars.paths.length === 3 && bars.paths.every((p) => p.closed)
  );
});

test('the Web snapshot and all three emitters share only registered, validated paths', () => {
  const web = emitWebVectors(header);
  assert.equal(web, read('./vectors.mjs'));
  assert.doesNotMatch(web, /node:|\bimport\b|innerHTML|<svg/);
  const { gpui, wgpu, slint } = emitVectors(header);
  assert.equal(gpui, wgpu);
  assert.match(gpui, /_=>None/);
  assert.match(slint, /text: root.name;/);
  assert.deepEqual(Object.keys(icons), [
    '+',
    '-',
    'check',
    'close',
    'arrow-right',
    'moon',
    'folder',
    'align-left',
  ]);
  for (const { id, paths, fill, stroke, view } of vectorRegistry()) {
    assert.deepEqual(path(icons[id], { view, stroke, fill }).paths, paths);
    assert.ok(gpui.includes(JSON.stringify(id)));
    assert.ok(slint.includes(`commands: "${icons[id]}";`));
  }
  for (const key of [
    '',
    'unknown',
    '__proto__',
    'constructor',
    'toString',
    '<svg/>',
    'M1 1H2',
    ['+'],
    null,
    { toString: () => 'moon' },
  ]) {
    assert.equal(iconElement(key), null);
  }
});

test('Web DOM keeps the slot size and paints each icon with the registered ink', (t) => {
  globalThis.document = createDocument();
  t.after(() => {
    delete globalThis.document;
  });
  for (const { id, view, fill, stroke } of vectorRegistry()) {
    const svg = iconElement(id);
    assert.equal(svg.namespaceURI, 'http://www.w3.org/2000/svg');
    assert.equal(svg.getAttribute('viewBox'), `0 0 ${view} ${view}`);
    assert.equal(svg.getAttribute('width'), '16');
    assert.equal(svg.getAttribute('height'), '16');
    assert.equal(svg.getAttribute('fill'), fill ? 'currentColor' : 'none');
    assert.equal(svg.getAttribute('stroke'), stroke ? 'currentColor' : 'none');
    assert.equal(svg.getAttribute('stroke-width'), String(stroke));
    assert.equal(svg.childElementCount, 1);
    assert.equal(svg.firstElementChild.getAttribute('d'), icons[id]);
  }
});
