import { inventory } from './ui-migration-inventory.mjs';

const result = inventory();
console.log(JSON.stringify(result, null, 2));
if (process.argv.includes('--check') && (result.selectors.length || result.problems.length)) process.exitCode = 1;
