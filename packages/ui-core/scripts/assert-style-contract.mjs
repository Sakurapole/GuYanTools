import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const requested = process.argv.slice(2);
const components = requested.length ? requested : readdirSync(resolve('src/components'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name.startsWith('gt-')).map((entry) => entry.name).sort();

const forbidden = /<style\b|innerHTML\s*=|`[^`]*:host\s*\{/;

for (const component of components) {
  const directory = resolve('src/components', component);
  const sourcePath = resolve(directory, `${component}.tsx`);
  const stylePath = resolve(directory, `${component}.css`);
  const contractPath = resolve(directory, `${component}.contract.ts`);

  if (!existsSync(sourcePath) || !existsSync(stylePath) || !existsSync(contractPath)) {
    throw new Error(`Missing style contract for ${component}`);
  }

  const source = readFileSync(sourcePath, 'utf8');
  if (!source.includes(`styleUrl: '${component}.css'`) || !source.includes('shadow: true') || forbidden.test(source)) {
    throw new Error(`Inline style contract violation: ${component}`);
  }
  const contract = readFileSync(contractPath, 'utf8');
  if (!contract.includes(`tag: '${component}'`) || !/parts:\s*\[[\s\S]*?\S[\s\S]*?\]/.test(contract) || !/variables:\s*\[/.test(contract)) {
    throw new Error(`Incomplete public style contract: ${component}`);
  }
}

const overlaySource = readFileSync(resolve('src/utils/overlay-controller.ts'), 'utf8');
if (/innerHTML|<style/.test(overlaySource)) {
  throw new Error('Overlay controller injects CSS.');
}
console.log(`Verified Shadow DOM and public style contracts for ${components.length} components.`);
