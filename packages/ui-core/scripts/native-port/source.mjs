import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { transpileSync } from '@stencil/core/compiler';
import { emitWebVectors } from './emit-vectors.mjs';
import { header } from './emit.mjs';
import { matrix, profiles, sizes as actionSizes, variants } from './matrix.mjs';

const core = path.resolve(import.meta.dirname, '../..');
export const root = path.resolve(core, '../..');
const components = path.join(core, 'src/components');
export const pilots = Object.keys(profiles);

// Compile from the working tree, not a potentially stale dist/ or generated API document.
function compile(file, source) {
  const result = transpileSync(source, { file, target: 'es2020', sourceMap: false });
  for (const diagnostic of result.diagnostics) {
    if (diagnostic.level === 'error') throw new Error(`${file}: ${diagnostic.messageText}`);
  }
  return result;
}

export function scan() {
  const modules = new Map();
  const inventory = fs
    .readdirSync(components)
    .filter((tag) => tag.startsWith('gt-'))
    .sort()
    .map((tag) => {
      const file = `${tag}.tsx`;
      const {
        code,
        data: [meta],
      } = compile(file, fs.readFileSync(path.join(components, tag, file), 'utf8'));
      assert.equal(meta.tagName, tag);
      if (pilots.includes(tag)) {
        const style = fs.readFileSync(path.join(components, tag, `${tag}.css`), 'utf8');
        const prop = (name) => meta.properties.find((p) => p.name === name);
        const profile = profiles[tag];
        if (profile.family === 'layout') {
          for (const field of profile.fields) assert.ok(prop(field), tag + ': missing ' + field);
          assert.equal(
            prop('bordered')?.defaultValue,
            'true',
            tag + ': unsupported default border'
          );
        }
        const choices = (name) => prop(name)?.complexType.resolved.split(' | ').sort();
        const defaultVariant = prop('variant')?.defaultValue?.replace(/^['"]|['"]$/g, '');
        modules.set(tag, {
          code,
          style,
          defaultVariant,
          sizes: choices('size'),
          variants: choices('variant'),
          shapes: choices('shape'),
          events: meta.events.map(({ name }) => name),
        });
      }
      return {
        tag,
        props: meta.properties.map(
          ({ name, attribute, complexType, defaultValue, reflect, mutable }) => ({
            name,
            attribute,
            type: complexType.original,
            defaultValue,
            reflect,
            mutable,
          })
        ),
        events: meta.events.map(({ name, complexType }) => ({
          name,
          detail: complexType.original,
        })),
        methods: meta.methods.map(({ name, complexType }) => ({
          name,
          signature: complexType.signature,
        })),
        elements: meta.htmlTagNames,
        adapter: profiles[tag]?.family ?? null,
      };
    });
  return { inventory, modules };
}

function sample(dir, modules) {
  const imports = {};
  for (const id of ['client', 'app-data', 'app-globals']) {
    const name = `@stencil/core/internal/${id}`;
    imports[name] = import.meta.resolve(name);
  }
  const groups = [];
  // Partial probes still need the real custom element mounted in the default slot.
  const requested = new Set(modules.keys());
  modules = new Map(modules);
  for (const tag of requested) {
    const child = profiles[tag].control;
    if (child && !modules.has(child)) modules.set(child, scan().modules.get(child));
  }
  const choices = (values) => values.map((value) => JSON.stringify(value)).sort();
  for (const [
    tag,
    { code, style, sizes, events, variants: options, shapes, defaultVariant },
  ] of modules) {
    const profile = profiles[tag];
    const action = profile.family === 'action';
    const layout = profile.family === 'layout';
    if (!layout)
      assert.deepEqual(
        sizes,
        choices(action ? actionSizes : ['md', 'sm']),
        `${tag}: update the size matrix`
      );
    assert.deepEqual(
      events,
      layout ? [] : [action ? 'gt-click' : 'gt-change'],
      `${tag}: unexpected events`
    );
    if (action) assert.deepEqual(options, choices(variants), `${tag}: update the variant matrix`);
    if (profile.circle)
      assert.deepEqual(shapes, choices(['circle', 'square']), `${tag}: unsupported shape`);
    if (action) assert.ok(variants.includes(defaultVariant), `${tag}: unsupported default variant`);
    if (requested.has(tag))
      groups.push({
        tag,
        profile,
        cases: matrix(tag).map((state) => ({ ...state, defaultVariant })),
      });
    const css = `${tag}.css?tag=${tag}&encapsulation=shadow`;
    assert.ok(code.includes(`./${css}`), `${tag}: expected a local Stencil shadow stylesheet`);
    assert.doesNotMatch(
      style,
      /@import\b|url\(/i,
      `${tag}: external CSS resources need an adapter`
    );
    fs.writeFileSync(path.join(dir, `${tag}.mjs`), code);
    fs.writeFileSync(path.join(dir, `${tag}.css.mjs`), compile(css, style).code);
    imports[`./${css}`] = `./${tag}.css.mjs`;
  }
  fs.writeFileSync(path.join(dir, 'matrix.json'), JSON.stringify(groups));
  fs.writeFileSync(path.join(dir, 'vectors.mjs'), emitWebVectors(header));
  for (const file of ['browser.mjs', 'layout-browser.mjs', 'interaction-browser.mjs'])
    fs.copyFileSync(path.join(import.meta.dirname, file), path.join(dir, file));
  fs.writeFileSync(
    path.join(dir, 'probe.html'),
    `<!doctype html><meta charset="utf-8">
    <script type="importmap">${JSON.stringify({ imports })}</script><body>`
  );
  const electron = createRequire(path.join(root, 'desktop/package.json'))('electron');
  const result = spawnSync(electron, [path.join(import.meta.dirname, 'probe.cjs'), dir], {
    windowsHide: true,
    stdio: 'inherit',
    timeout: 30000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, 'Web component probe failed');
  return JSON.parse(fs.readFileSync(path.join(dir, 'samples.json'), 'utf8'));
}

export function capture(modules) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-native-port-'));
  try {
    return sample(temp, modules);
  } finally {
    if (
      path.dirname(temp) === path.resolve(os.tmpdir()) &&
      path.basename(temp).startsWith('gt-native-port-')
    ) {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
