import { spawnSync } from 'node:child_process';
import { profiles } from './matrix.mjs';
import { lower } from './selection.mjs';
import { lowerLayout } from './layout.mjs';
import { emitLayouts } from './emit-layout.mjs';
import { lowerAction } from './action.mjs';
import { lowerComposition } from './composition-lower.mjs';
import { emitTree } from './emit-tree.mjs';
import { emit, outputFile, header } from './emit.mjs';
import { emitActions } from './emit-action.mjs';
import { foundation, emitFoundation } from './foundation.mjs';
import { emitVectors, emitWebVectors } from './emit-vectors.mjs';

function formatRust(input) {
  const result = spawnSync('rustfmt', ['--edition', '2021', '--emit', 'stdout'], {
    input,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.replaceAll('\r\n', '\n');
}

export function compilePorts(samples) {
  const outputs = {};
  const controls = [];
  const shared = foundation();
  const add = (family, sources) => {
    for (const [kit, source] of Object.entries(sources))
      outputs[outputFile(kit, family)] = kit === 'slint' ? source : formatRust(source);
  };
  add('foundation', emitFoundation(shared, header));
  add('vectors', emitVectors(header));
  const composition = Object.keys(profiles)
    .filter((tag) => profiles[tag].family === 'composition')
    .map((tag) =>
      lowerComposition(
        tag,
        samples.filter((s) => s.tag === tag)
      )
    );
  outputs['packages/ui-core/scripts/native-port/vectors.mjs'] = emitWebVectors(header);
  for (const [family, read, write] of [
    ['selection', lower, emit],
    ['action', lowerAction, emitActions],
    ['layout', lowerLayout, emitLayouts],
  ]) {
    const group = Object.keys(profiles)
      .filter((tag) => profiles[tag].family === family)
      .map((tag) =>
        read(
          tag,
          samples.filter((s) => s.tag === tag)
        )
      );
    controls.push(...group);
    add(family, write(group, controls));
  }
  controls.push(...composition);
  outputs['native_apps/crates/native-ui-contract/src/gallery/tree/templates.rs'] = formatRust(
    emitTree(composition, controls.find((c) => c.tag === 'gt-button').metrics.sm)
  );
  return { controls, outputs, foundation: shared };
}
