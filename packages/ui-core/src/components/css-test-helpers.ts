// Compare CSS rules and declarations while retaining selector and value semantics.
// These component styles use flat declaration blocks; nested at-rules are skipped.
function normalizeCss(value: string): string {
  return value
    .replace(/'([^'\\]*)'/g, '"$1"')
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*,\s*/g, ', ')
    .trim();
}

function rules(source: string): Array<{ selector: string; declarations: Record<string, string> }> {
  return Array.from(
    source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g),
    ([, selector, body]) => ({
      selector: normalizeCss(selector),
      declarations: Object.fromEntries(
        body.split(';').flatMap((declaration) => {
          const colon = declaration.indexOf(':');
          return colon < 0
            ? []
            : [[declaration.slice(0, colon).trim(), normalizeCss(declaration.slice(colon + 1))]];
        })
      ),
    })
  );
}

export function cssDeclarations(source: string, selector?: string): Array<Record<string, string>> {
  return rules(source)
    .filter(
      (rule) =>
        selector === undefined ||
        rule.selector === normalizeCss(selector) ||
        // Only split selector lists outside pseudo-class arguments and attributes.
        rule.selector
          .split(/,(?![^()[\]]*[)\]])/)
          .some((item) => item.trim() === normalizeCss(selector))
    )
    .map((rule) => rule.declarations);
}

export function cssSelectors(source: string): string[] {
  return rules(source).map((rule) => rule.selector);
}
