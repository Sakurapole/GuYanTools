import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { capture, pilots, root, scan } from './source.mjs';
import { compilePorts } from './compile.mjs';
import { header } from './emit.mjs';
import {
  artifacts,
  checkArtifacts,
  writeArtifacts,
  summary as boundarySummary,
} from './boundary.mjs';

const { values: flags } = parseArgs({
  options: {
    inventory: { type: 'boolean' },
    capabilities: { type: 'boolean' },
    contracts: { type: 'boolean' },
    readiness: { type: 'boolean' },
    promotion: { type: 'boolean' },
    check: { type: 'boolean' },
  },
});
assert.ok(
  [flags.inventory, flags.capabilities, flags.contracts, flags.readiness, flags.promotion].filter(
    Boolean
  ).length <= 1,
  'Use only one report mode at a time'
);
assert.ok(!(flags.inventory && flags.check), 'Use --inventory or --check separately');

const { inventory, modules } = scan();
const boundary = artifacts(inventory);
if (flags.capabilities || flags.contracts || flags.readiness || flags.promotion) {
  writeArtifacts(boundary);
  console.log(
    JSON.stringify(
      flags.capabilities
        ? boundarySummary(boundary.report)
        : {
            ...boundarySummary(boundary.report),
            contracts: Object.keys(boundary.report.components).length,
          },
      null,
      2
    )
  );
  process.exit(0);
}
if (flags.check) checkArtifacts(boundary);
else writeArtifacts(boundary);
if (flags.inventory) {
  console.log(JSON.stringify(inventory, null, 2));
} else {
  const samples = capture(modules);
  const { controls, outputs, foundation } = compilePorts(samples);
  const summary = {
    samples: samples.length,
    visualStates: samples.reduce(
      (total, row) => total + Object.keys(row.interaction ?? {}).length,
      0
    ),
    layoutSamples: samples.filter((row) => row.tree).length,
    compositionSamples: samples.filter((row) => row.composition).length,
    files: Object.keys(outputs).length,
  };
  const changes = new Map();
  for (const [file, source] of Object.entries(outputs)) {
    const target = path.join(root, file);
    const before = fs.existsSync(target)
      ? fs.readFileSync(target, 'utf8').replaceAll('\r\n', '\n')
      : null;
    if (before === source) continue;
    assert.ok(before === null || before.startsWith(header), `Not a generated file: ${target}`);
    changes.set(target, source);
  }
  if (flags.check) {
    assert.equal(
      changes.size,
      0,
      `Run pnpm run native-components:port to update: ${[...changes.keys()].join(', ')}`
    );
  } else {
    for (const [target, source] of changes) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, source);
    }
    const out = path.join(root, 'output/native-port');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(
      path.join(out, 'report.json'),
      JSON.stringify({ summary, inventory, samples, controls, foundation }, null, 2) + '\n'
    );
  }
  console.log(
    `${flags.check ? 'Checked' : 'Generated'} ${pilots.join(', ')}: ${summary.samples} web samples (${summary.layoutSamples} layout samples, ${summary.compositionSamples} composition samples, ${summary.visualStates} interaction observations), ${summary.files} files for Web, Slint, GPUI and wgpu. ${inventory.length} components inventoried.`
  );
}
