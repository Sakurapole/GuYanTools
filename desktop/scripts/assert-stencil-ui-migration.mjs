import { inventory } from './ui-migration-inventory.mjs';

const result = inventory();
if (result.selectors.length || result.problems.length) {
  console.error(JSON.stringify(result, null, 2));
  process.exitCode = 1;
} else {
  console.log(`Verified ${result.stencil} Stencil adapters and ${result.compositions.length} documented host composition; no legacy UI selectors.`);
}
