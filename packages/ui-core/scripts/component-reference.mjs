import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

const directory = resolve('src/components');
const lines = ['# Shared UI Component API', '', '> Generated from ui-core source and public style contracts. Run `pnpm --dir packages/ui-core run docs:api` after public API changes.', '', 'Complex properties are JavaScript properties, not JSON HTML attributes. Vue plugin/React bindings expose `Gt*` and `onGt*` events. Desktop `Ui*` adapters keep legacy `modelValue` and Vue events.', '', 'Parts rendered in a body portal cannot be styled with `host::part(...)`. Use the documented variables on the host; the shared overlay stylesheet receives them. Tree parts are forwarded with `exportparts`.', ''];
const print = (value) => `\`${value.replaceAll('`', '\\`').replaceAll('|', '\\|').replace(/\s+/g, ' ')}\``;
for (const tag of readdirSync(directory).filter((name) => name.startsWith('gt-')).sort()) {
  const source = readFileSync(resolve(directory, tag, `${tag}.tsx`), 'utf8');
  const file = ts.createSourceFile(`${tag}.tsx`, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const klass = file.statements.find(ts.isClassDeclaration);
  const rows = [];
  for (const member of klass.members) {
    const decorators = ts.canHaveDecorators(member) ? ts.getDecorators(member) ?? [] : [];
    for (const decorator of decorators) {
      const expression = decorator.expression;
      if (!ts.isCallExpression(expression)) continue;
      const kind = expression.expression.getText(file);
      if (!['Prop', 'Event', 'Method'].includes(kind)) continue;
      const name = member.name?.getText(file) ?? '';
      const options = expression.arguments[0]?.getText(file) ?? '';
      const eventName = /eventName:\s*['"]([^'"]+)/.exec(options)?.[1];
      const attribute = /attribute:\s*['"]([^'"]+)/.exec(options)?.[1];
      const type = member.type?.getText(file) ?? 'inferred';
      const initial = member.initializer?.getText(file) ?? '—';
      rows.push(`| ${kind} | ${print(eventName ?? name)} | ${print(type)} | ${print(initial)} | ${attribute ? print(attribute) : ''} |`);
    }
  }
  const contractSource = readFileSync(resolve(directory, tag, `${tag}.contract.ts`), 'utf8');
  const contractFile = ts.createSourceFile('contract.ts', contractSource, ts.ScriptTarget.Latest, true);
  const statement = contractFile.statements.find(ts.isVariableStatement);
  let value = statement.declarationList.declarations[0].initializer;
  if (ts.isAsExpression(value)) value = value.expression;
  const contract = {};
  for (const property of value.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    let array = property.initializer;
    if (ts.isAsExpression(array)) array = array.expression;
    if (ts.isArrayLiteralExpression(array)) contract[property.name.getText(contractFile)] = array.elements.map((element) => element.text);
  }
  const slots = [...new Set([...source.matchAll(/<slot\b([^>]*?)(?:>|\/)/gs)].map((match) => /name="([^"]+)"/.exec(match[1])?.[1] ?? 'default'))];
  lines.push(`## ${tag}`, '', '| Kind | Name | Type | Default | HTML attribute override |', '| --- | --- | --- | --- | --- |', ...rows, '', `Slots: ${slots.length ? slots.map(print).join(', ') : 'none'}.`, '', `Parts: ${(contract.parts ?? []).map(print).join(', ')}.`, '');
  if (contract.dynamicParts) lines.push(`Dynamic parts: ${contract.dynamicParts.map(print).join(', ')}.`, '');
  if (contract.portalParts) lines.push(`Portal parts: ${contract.portalParts.map(print).join(', ')}.`, '');
  lines.push(`Variables: ${(contract.variables ?? []).map(print).join(', ')}.`, '');
}
const target = resolve('../../docs/desktop/UI_COMPONENT_API.md');
const output = `${lines.join('\n').trimEnd()}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== output) throw new Error('UI_COMPONENT_API.md is stale; run docs:api.');
} else writeFileSync(target, output);
console.log(`Verified API reference for ${lines.filter((line) => line.startsWith('## gt-')).length} components.`);
