import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const legacyClass = /\.ui-(?:button|icon-button|input|textarea|card|dialog|drawer|select|checkbox|radio|switch|tabs|tooltip|field|range|slider-field|scrollbar|tree(?:-node)?|transfer-box|color-picker|font-picker|suggest-input|file-input|file-icon|panel-header|toolbar|setting-row|tag-chip|link)(?=[\s.:#>+~,\[({_-]|$)/;

// Scan rule preludes only: quoted copy, comments and --ui-* token values are not selectors.
export function findLegacySelectors(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, (value) => value.replace(/[^\n]/g, ' '));
  const entries = [];
  let boundary = 0;
  let quote = '';
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '{') {
      const raw = source.slice(boundary, index);
      const selector = raw.trim();
      if (legacyClass.test(selector)) {
        const offset = boundary + raw.search(/\S/);
        entries.push({ line: source.slice(0, offset).split('\n').length, selector });
      }
    }
    if (char === '{' || char === '}' || char === ';') boundary = index + 1;
  }
  return entries;
}

function filesIn(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? filesIn(path) : /\.(vue|scss|css)$/.test(path) ? [path] : [];
  });
}

export function inventory() {
  const directory = resolve(projectRoot, 'desktop/src/windows/main');
  const selectors = [];
  for (const file of filesIn(directory)) {
    const source = readFileSync(file, 'utf8');
    const styles = file.endsWith('.vue')
      ? [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((match) => ({
          css: match[1], offset: source.slice(0, match.index + match[0].indexOf('>') + 1).split('\n').length - 1,
        }))
      : [{ css: source, offset: 0 }];
    for (const { css, offset } of styles) {
      for (const entry of findLegacySelectors(css)) selectors.push({ file: relative(projectRoot, file).replaceAll('\\', '/'), ...entry, line: entry.line + offset });
    }
  }
  const adapters = readdirSync(resolve(directory, 'components/ui')).filter((name) => /^Ui.*\.vue$/.test(name)).sort();
  const registryPath = resolve(directory, 'components/ui/migration-status.json');
  const registry = existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, 'utf8')) : {};
  const problems = [];
  for (const file of adapters) {
    const source = readFileSync(resolve(directory, 'components/ui', file), 'utf8');
    const status = registry[file];
    if (!status) { problems.push(`Unclassified adapter: ${file}`); continue; }
    if (status.kind === 'composition') {
      if (!status.reason) problems.push(`Missing composition boundary: ${file}`);
    } else if (status.kind !== 'stencil' || !/@guyantools\/ui-(?:vue|core)/.test(source) || /<style|<Teleport/.test(source)) {
      problems.push(`Legacy implementation in adapter: ${file}`);
    } else if (!existsSync(resolve(projectRoot, `packages/ui-core/src/components/${status.tag}/${status.tag}.tsx`))) {
      problems.push(`Missing core implementation: ${status.tag}`);
    }
  }
  for (const file of Object.keys(registry)) if (!adapters.includes(file)) problems.push(`Stale adapter classification: ${file}`);
  return { adapters: adapters.length, stencil: Object.values(registry).filter((entry) => entry.kind === 'stencil').length, compositions: Object.entries(registry).filter(([, entry]) => entry.kind === 'composition'), selectors, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = inventory();
  console.log(JSON.stringify(result, null, 2));
  if (process.argv.includes('--check') && (result.selectors.length || result.problems.length)) process.exitCode = 1;
}
