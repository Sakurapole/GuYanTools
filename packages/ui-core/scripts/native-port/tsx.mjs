import ts from 'typescript';
import { inspectTemplate, validateBindings } from './composition.mjs';

export { validateBindings } from './composition.mjs';

const componentTag = (name) =>
  typeof name === 'string' && /^gt-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name);
const propertyName = (name) =>
  /^(?:variant|size|shape|type|disabled|checked|indeterminate|active|block|value|label|heading|subtitle|title|name|id|aria-[a-z][a-z0-9]*(?:-[a-z0-9]+)*|data-[a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/.test(
    name
  );

function unwrap(expr) {
  while (expr && ts.isParenthesizedExpression(expr)) expr = expr.expression;
  return expr;
}

// Only a direct property read is a field. No JavaScript expression crosses the IR boundary.
function field(expr) {
  if (
    !expr ||
    !ts.isPropertyAccessExpression(expr) ||
    expr.questionDotToken ||
    expr.expression.kind !== ts.SyntaxKind.ThisKeyword ||
    !ts.isIdentifier(expr.name) ||
    expr.name.text in Object.prototype ||
    expr.name.text === 'prototype'
  )
    throw new Error('Expected a safe this.field binding');
  return expr.name.text;
}

function stringLiteral(expr) {
  return ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr);
}

function hiddenCondition(expr) {
  const not = ts.isPrefixUnaryExpression(expr) && expr.operator === ts.SyntaxKind.ExclamationToken;
  const read = not ? unwrap(expr.operand) : expr;
  if (
    ts.isPropertyAccessExpression(read) &&
    !read.questionDotToken &&
    ts.isIdentifier(read.name) &&
    ts.isPropertyAccessExpression(read.expression) &&
    field(read.expression) === 'slots'
  ) {
    return { field: `slots.${read.name.text}`, ...(not && { not: true }) };
  }
  return { field: field(read), ...(not && { not: true }) };
}

function property(expr) {
  if (!expr || expr.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (expr.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (stringLiteral(expr)) return expr.text;
  if (ts.isNumericLiteral(expr)) return Number(expr.text);
  return { field: field(expr) };
}

// CSS comes from the live probe. Accept only class tokens and the toolbar-style interpolations.
function checkClass(expr) {
  const tokens = (node) => {
    if (!/^[a-zA-Z0-9_ -]*$/.test(node.text)) throw new Error('Unsafe class tokens');
  };
  if (stringLiteral(expr)) return tokens(expr);
  if (!ts.isTemplateExpression(expr)) throw new Error('Unsupported dynamic class');
  tokens(expr.head);
  for (const { expression, literal } of expr.templateSpans) {
    tokens(literal);
    if (
      ts.isConditionalExpression(expression) &&
      stringLiteral(expression.whenTrue) &&
      stringLiteral(expression.whenFalse)
    ) {
      field(expression.condition);
      tokens(expression.whenTrue);
      tokens(expression.whenFalse);
    } else field(expression);
  }
}

// Stencil slot refs only store their argument. The callback is never executed.
function checkSlotRef(expr, name) {
  if (
    ts.isArrowFunction(expr) &&
    expr.parameters.length === 1 &&
    ts.isBlock(expr.body) &&
    expr.body.statements.length === 1
  ) {
    const [parameter] = expr.parameters;
    const [statement] = expr.body.statements;
    const assign = ts.isExpressionStatement(statement) && statement.expression;
    if (
      !parameter.initializer &&
      !parameter.dotDotDotToken &&
      ts.isIdentifier(parameter.name) &&
      assign &&
      ts.isBinaryExpression(assign) &&
      assign.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      field(assign.left) === `${name}Slot` &&
      ts.isIdentifier(assign.right) &&
      assign.right.text === parameter.name.text
    )
      return;
  }
  throw new Error(`Unsupported ref for slot: ${name}`);
}

function attributes(node, properties) {
  const seen = new Set();
  let ref;
  if (node.tag === 'slot') node.slot = '';
  for (const attr of properties) {
    if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name))
      throw new Error('Unsupported JSX spread or namespaced attribute');
    const key = attr.name.text;
    if (seen.has(key)) throw new Error(`Duplicate attribute: ${key}`);
    seen.add(key);
    let expr = attr.initializer;
    if (expr && ts.isJsxExpression(expr)) {
      if (expr.dotDotDotToken || !expr.expression) throw new Error(`Unsupported attribute: ${key}`);
      expr = unwrap(expr.expression);
    }

    if (key === 'part' || key === 'slot' || (key === 'name' && node.tag === 'slot')) {
      if (!expr || !stringLiteral(expr))
        throw new Error(`Expected static ${key === 'part' ? 'part' : 'slot name'}`);
      if (key === 'part') node.part = expr.text;
      else node.slot = expr.text;
    } else if (key === 'hidden') {
      if (!expr) throw new Error('Expected a safe hidden condition');
      node.hidden = hiddenCondition(expr);
    } else if (key === 'class') {
      if (!expr) throw new Error('Expected a static or safe class expression');
      checkClass(expr);
    } else if (key === 'data-variant' && expr && field(expr) === 'variant') {
      // This is a host presentation attribute used by gt-card. The dependency is in part/hidden.
    } else if (node.tag === 'slot' && key === 'onSlotchange') {
      if (field(expr) !== 'syncSlots') throw new Error('Unsupported slotchange handler');
    } else if (node.tag === 'slot' && key === 'ref') {
      if (!expr) throw new Error('Expected a safe slot ref');
      ref = expr;
    } else if (componentTag(node.tag) && propertyName(key)) {
      node.attrs ??= {};
      Object.defineProperty(node.attrs, key, {
        value: property(expr),
        enumerable: true,
      });
    } else {
      throw new Error(`Unsupported or unsafe attribute on ${node.tag}: ${key}`);
    }
  }
  if (ref) checkSlotRef(ref, node.slot);
}

function element(expr, root = false) {
  const paired = ts.isJsxElement(expr);
  const opening = paired ? expr.openingElement : expr;
  if (
    (!paired && !ts.isJsxSelfClosingElement(expr)) ||
    !ts.isIdentifier(opening.tagName) ||
    opening.typeArguments
  )
    throw new Error('Unsupported dynamic JSX structure');
  const tag = opening.tagName.text;
  const content = paired
    ? expr.children.filter(
        (child) =>
          !(ts.isJsxText(child) && !child.text.trim()) &&
          !(ts.isJsxExpression(child) && !child.expression)
      )
    : [];

  if (tag === 'Host') {
    if (!root || opening.attributes.properties.length || content.length !== 1)
      throw new Error('Expected one static Host child');
    return element(content[0]);
  }

  const node = { tag, children: [] };
  attributes(node, opening.attributes.properties);
  for (const child of content) {
    if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
      node.children.push(element(child));
      continue;
    }
    if (!ts.isJsxExpression(child)) throw new Error('Static JSX text is not a supported binding');
    if (child.dotDotDotToken) throw new Error('Unsupported JSX spread child');
    const value = unwrap(child.expression);
    if (
      ts.isConditionalExpression(value) &&
      unwrap(value.whenFalse).kind === ts.SyntaxKind.NullKeyword
    ) {
      const branch = element(unwrap(value.whenTrue));
      branch.when = field(unwrap(value.condition));
      node.children.push(branch);
    } else {
      if (content.length !== 1) throw new Error('Unsupported mixed or dynamic JSX children');
      const name = field(value);
      if (tag === 'gt-button') {
        node.kind = 'button';
        node.field = name;
      } else node.text = name;
    }
  }
  return node;
}

export function parseTemplate(tag, sourceText) {
  if (!componentTag(tag)) throw new Error(`Unsafe component tag: ${tag}`);
  if (typeof sourceText !== 'string') throw new Error('Expected TSX source text');
  const file = ts.createSourceFile(
    `${tag}.tsx`,
    sourceText,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TSX
  );
  if (file.parseDiagnostics.length)
    throw new Error(
      `${tag}: invalid TSX: ${ts.flattenDiagnosticMessageText(file.parseDiagnostics[0].messageText, ' ')}`
    );
  const renders = file.statements
    .filter(ts.isClassDeclaration)
    .flatMap((klass) =>
      klass.members.filter(
        (member) =>
          ts.isMethodDeclaration(member) &&
          ts.isIdentifier(member.name) &&
          member.name.text === 'render'
      )
    );
  const body = renders[0]?.body?.statements;
  if (
    renders.length !== 1 ||
    body?.length !== 1 ||
    !ts.isReturnStatement(body[0]) ||
    !body[0].expression
  )
    throw new Error(`${tag}: expected one render method with a single JSX return`);

  const template = element(unwrap(body[0].expression), true);
  const { tags } = inspectTemplate(template);
  if (tags.has(tag)) throw new Error(`${tag}: recursive template`);
  return template;
}
