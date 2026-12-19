// Read declarations, never execute component code. Only the strict adapter in tsx.mjs
// may turn a template into renderable IR. This reader also inventories unsupported TSX.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { policyFor, resolveDependencies } from './capability.mjs';

const unique = (values) => [...new Set(values)].sort();
const source = (n) => n.getText().replaceAll('\r\n', '\n');
const literal = (node) => (node && ts.isStringLiteralLike(node) ? node.text : null);
function attribute(element, name) {
  const attr = element.attributes.properties.find(
    (a) => ts.isJsxAttribute(a) && a.name.text === name
  );
  if (!attr) return undefined;
  const value = attr.initializer;
  return value && ts.isJsxExpression(value) ? value.expression : (value ?? attr);
}

function styleContract(file, tag) {
  const ast = ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const unwrap = (node) => (ts.isAsExpression(node) ? node.expression : node);
  const init = unwrap(
    ast.statements.find(ts.isVariableStatement).declarationList.declarations[0].initializer
  );
  const style = { parts: [], dynamicParts: [], portalParts: [], variables: [] };
  let name;
  for (const prop of init.properties) {
    const key = prop.name.text;
    const value = unwrap(prop.initializer);
    if (key === 'tag') name = literal(value);
    else if (Object.hasOwn(style, key)) {
      assert.ok(
        ts.isArrayLiteralExpression(value) && value.elements.every((e) => literal(e)),
        tag + ': invalid ' + key
      );
      style[key] = unique(value.elements.map(literal));
    }
  }
  assert.equal(name, tag, 'Incorrect style contract');
  assert.ok(style.parts.length, tag + ': missing public parts');
  return style;
}

function slotInfo(node) {
  const name = attribute(node, 'name');
  const conditions = [];
  for (let p = node; p && !ts.isClassDeclaration(p); p = p.parent) {
    const el = ts.isJsxElement(p) ? p.openingElement : p === node ? node : null;
    const hidden = el && attribute(el, 'hidden');
    if (hidden) conditions.push({ hidden: source(hidden) });
    if (ts.isConditionalExpression(p.parent))
      conditions.push({ when: source(p.parent.condition), positive: p.parent.whenTrue === p });
    if (
      ts.isBinaryExpression(p.parent) &&
      p.parent.right === p &&
      p.parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    )
      conditions.push({ when: source(p.parent.left), positive: true });
  }
  const fallback =
    ts.isJsxElement(node.parent) &&
    node.parent.children.some((c) => !ts.isJsxText(c) || c.text.trim());
  return {
    name: name === undefined ? '' : literal(name),
    fallback,
    conditions,
    optional: fallback || conditions.length > 0 ? true : null,
  };
}

export function inspectDeclarations(file) {
  const slots = [],
    dependencies = [],
    exportParts = [],
    parts = [],
    gaps = new Set(),
    capabilities = new Set(),
    emits = new Map(),
    elements = [];
  function element(tag) {
    if (tag.startsWith('gt-')) dependencies.push(tag);
    else if (/^[a-z]/.test(tag)) elements.push(tag);
    else if (tag !== 'Host') gaps.add('DYNAMIC_JSX');
  }
  function visit(n) {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = source(n.tagName);
      element(tag);
      if (tag === 'slot') {
        const slot = slotInfo(n);
        if (slot.name === null) gaps.add('DYNAMIC_SLOT');
        else if (slots.some((s) => s.name === slot.name)) gaps.add('DUPLICATE_SLOT');
        slots.push(slot);
      }
      const part = attribute(n, 'part');
      if (part && literal(part) === null) gaps.add('DYNAMIC_PART');
      if (literal(part)) parts.push(...literal(part).split(/\s+/));
      const exported = attribute(n, 'exportparts');
      if (exported) {
        if (literal(exported) === null) gaps.add('DYNAMIC_EXPORTPARTS');
        exportParts.push({
          tag,
          parts:
            literal(exported)
              ?.split(',')
              .map((s) => s.trim()) ?? null,
          expression: source(exported),
        });
      }
      if (
        tag === 'textarea' ||
        (tag === 'input' &&
          !['checkbox', 'radio', 'range', 'file', 'color'].includes(literal(attribute(n, 'type'))))
      ) {
        capabilities.add('text-input');
        gaps.add('IME_REQUIRED');
      }
    }
    if (
      ts.isJsxSpreadAttribute(n) ||
      (ts.isJsxExpression(n) &&
        (n.dotDotDotToken ||
          (n.expression && ts.isCallExpression(n.expression) && !ts.isJsxAttribute(n.parent))))
    )
      gaps.add('DYNAMIC_JSX');
    if (ts.isNewExpression(n) && source(n.expression) === 'OverlayPortal') {
      capabilities.add('portal');
      gaps.add('POPUP_LIFECYCLE_REQUIRED');
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const call = n.expression.name.text;
      if (call === 'createElement' && source(n.expression.expression) === 'document') {
        const name = literal(n.arguments[0]);
        if (name) element(name);
        else gaps.add('DYNAMIC_JSX');
      }
      if (call === 'setPointerCapture') {
        capabilities.add('pointer-capture');
        gaps.add('POINTER_CAPTURE_REQUIRED');
      }
      if (call === 'getBoundingClientRect') capabilities.add('measurement');
      if (call === 'focus') capabilities.add('focus');
      if (call === 'emit' && ts.isPropertyAccessExpression(n.expression.expression)) {
        const key = n.expression.expression.name.text;
        let owner = n;
        while (owner && !ts.isClassElement(owner)) owner = owner.parent;
        if (owner?.name) {
          if (!emits.has(key)) emits.set(key, new Set());
          emits.get(key).add(source(owner.name));
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(file);
  if (slots.length) capabilities.add('slots');
  if (elements.includes('svg')) capabilities.add('svg');
  if (dependencies.length) capabilities.add('children');
  return {
    slots,
    dependencies: unique(dependencies),
    exportParts,
    templateParts: unique(parts),
    domElements: unique(elements),
    capabilities: [...capabilities].sort(),
    gaps: [...gaps],
    emits,
  };
}

// Use the checker to resolve local/imported interfaces. No DOM lib: platform handles,
// recursive fields and open dictionaries must not silently become JSON objects.
function shape(checker, type, gaps, seen = new Set()) {
  const flags = type.flags;
  const F = ts.TypeFlags;
  for (const key of ['String', 'Boolean', 'Number', 'Void', 'Undefined', 'Null'])
    if (flags & F[key]) return { kind: key.toLowerCase() };
  if (type.isStringLiteral() || type.isNumberLiteral())
    return { kind: 'literal', value: type.value };
  if (flags & F.BooleanLiteral)
    return { kind: 'literal', value: checker.typeToString(type) === 'true' };
  const nested = (t) => shape(checker, t, gaps, new Set([...seen, type]));
  if (!seen.has(type) && seen.size < 8) {
    if (type.isUnion()) {
      const nullable = type.types.some((t) => t.flags & F.Null);
      const optional = type.types.some((t) => t.flags & F.Undefined);
      const members = type.types.filter((t) => !(t.flags & (F.Null | F.Undefined)));
      const result =
        members.length === 1
          ? nested(members[0])
          : members.length && members.every((t) => t.isStringLiteral())
            ? { kind: 'enum', values: members.map((t) => t.value).sort() }
            : { kind: 'union', members: members.map(nested) };
      return { ...result, ...(nullable && { nullable }), ...(optional && { optional }) };
    }
    if (checker.isArrayType(type))
      return { kind: 'array', items: nested(checker.getTypeArguments(type)[0]) };
    if (
      type.aliasSymbol?.name === 'Record' &&
      type.aliasTypeArguments?.length === 2 &&
      type.aliasTypeArguments[0].flags & F.String
    )
      return { kind: 'record', values: nested(type.aliasTypeArguments[1]) };
    if (
      flags & F.Object &&
      type.getProperties().length &&
      !type.getCallSignatures().length &&
      !type.getStringIndexType() &&
      type
        .getProperties()
        .every((p) => p.valueDeclaration && !p.valueDeclaration.getSourceFile().isDeclarationFile)
    ) {
      return {
        kind: 'object',
        fields: Object.fromEntries(
          type.getProperties().map((p) => [
            p.name,
            {
              ...nested(checker.getTypeOfSymbol(p)),
              ...(p.flags & ts.SymbolFlags.Optional ? { optional: true } : {}),
            },
          ])
        ),
      };
    }
  }
  gaps.add('OPAQUE_TYPE');
  return {
    kind: 'opaque',
    typescript: checker.typeToString(type),
    reason: 'requires-manual-schema',
  };
}

export function contracts(files, modules, matrix) {
  const program = ts.createProgram(
    files.map((f) => f.file),
    {
      types: [],
      lib: ['lib.es5.d.ts'],
      strictNullChecks: true,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.Latest,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    }
  );
  const checker = program.getTypeChecker();
  const inventory = files.map(({ file, meta }) => {
    const tag = meta.tagName;
    const ast = program.getSourceFile(file);
    const component = ast.statements.find(
      (d) => ts.isClassDeclaration(d) && d.name?.text === meta.componentClassName
    );
    assert.ok(component, tag + ': missing component class');
    const member = (name) => component.members.find((m) => m.name?.getText() === name);
    const { emits, ...template } = inspectDeclarations(ast);
    const policy = policyFor(tag, matrix);
    const gaps = new Set([...(policy.gaps ?? []), ...template.gaps]);
    const props = meta.properties.map(
      ({ name, attribute, complexType, defaultValue, reflect, mutable, required, optional }) => ({
        name,
        attribute: attribute ?? null,
        type: complexType.original,
        shape: shape(checker, checker.getTypeAtLocation(member(name)), gaps),
        defaultValue: defaultValue ?? null,
        reflect,
        mutable,
        required,
        optional,
      })
    );
    const events = meta.events.map(
      ({ name, method, complexType, bubbles, cancelable, composed }) => {
        const sites = [...(emits.get(method) ?? [])];
        if (!sites.length) gaps.add('UNKNOWN_EVENT_TRIGGER');
        const type = member(method)?.type?.typeArguments?.[0];
        assert.ok(type, tag + ': missing event type ' + name);
        const category = /^gt-(open|close|focus|blur|after-close)$/.test(name)
          ? 'lifecycle'
          : name.endsWith('change')
            ? 'state'
            : 'interaction';
        return {
          name,
          detail: complexType.original,
          shape: shape(checker, checker.getTypeFromTypeNode(type), gaps),
          category,
          emitSites: sites,
          bubbles,
          cancelable,
          composed,
        };
      }
    );
    const methods = meta.methods.map(({ name, complexType: t }) => {
      const m = member(name);
      gaps.add('UNSUPPORTED_METHOD');
      const async =
        !!(ts.getCombinedModifierFlags(m) & ts.ModifierFlags.Async) ||
        t.return.startsWith('Promise<');
      return {
        name,
        signature: t.signature,
        parameters: t.parameters.map(({ name, type }) => ({ name, type })),
        returns: t.return,
        async,
        command: null,
        gap: 'UNSUPPORTED_METHOD',
        capabilities: template.capabilities,
      };
    });
    const adapter = modules.get(tag);
    const bindings = adapter?.dependencies ?? (adapter?.control ? [adapter.control] : []);
    for (const slot of template.slots)
      if (adapter?.bindings?.[slot.name]?.optional) slot.optional = true;
    return {
      tag,
      ...policy,
      props,
      events,
      methods,
      elements: meta.htmlTagNames,
      ...template,
      ...styleContract(file.replace(/\.tsx$/, '.contract.ts'), tag),
      dependencies: unique([...template.dependencies, ...bindings]),
      bindingDependencies: bindings,
      adapter: adapter ? policy.family : null,
      gaps: [...gaps],
    };
  });
  resolveDependencies(inventory);
  return inventory;
}
