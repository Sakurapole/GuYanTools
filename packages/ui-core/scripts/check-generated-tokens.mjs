import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = JSON.parse(fs.readFileSync(path.join(root, 'tokens', 'tokens.json'), 'utf8'));
const generated = fs.readFileSync(path.join(root, 'src', 'styles', 'tokens.generated.css'), 'utf8');
for (const [name, value] of Object.entries(source.base)) assert.match(generated, new RegExp(`--gt-${name}:\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};`));
for (const mode of ['light', 'dark']) {
  const css = fs.readFileSync(path.join(root, 'src', 'styles', 'themes', `${mode}.css`), 'utf8');
  for (const [name, value] of Object.entries(source.themes[mode])) assert.match(css, new RegExp(`--gt-${name}:\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};`));
}
console.log('generated UI tokens: PASS');
