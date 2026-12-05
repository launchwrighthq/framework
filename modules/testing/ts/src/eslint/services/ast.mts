/** A loosely typed ESTree node: the rules read only a few fields of each node. */
export type AnyNode = { type: string; [key: string]: any };

const TEST_ROOTS = new Set(['it', 'test']);

/** The dotted name of an identifier or member chain such as `vi.mock`, else null. */
export function dottedName(node: AnyNode | null | undefined): string | null {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier') {
    const object = dottedName(node.object);
    return object === null ? null : `${object}.${node.property.name}`;
  }
  return null;
}

/** True for `it(...)`, `test(...)`, `it.fails(...)`, `it.only(...)` and `it.each(rows)(...)`. */
export function isTestCall(node: AnyNode): boolean {
  if (node.type !== 'CallExpression') return false;
  let callee: AnyNode = node.callee;
  if (callee.type === 'CallExpression') callee = callee.callee;
  const name = dottedName(callee);
  if (name === null) return false;
  const [root] = name.split('.');
  return TEST_ROOTS.has(root ?? '');
}

/** The text of a string literal or an expression-free template literal, else null. */
export function staticText(node: AnyNode | undefined): string | null {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

/** The value of a numeric literal, else null. */
export function numberValue(node: AnyNode | undefined): number | null {
  return node && node.type === 'Literal' && typeof node.value === 'number' ? node.value : null;
}

export function isFunction(node: AnyNode | undefined): boolean {
  return !!node && (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression');
}

/** The name of a property key, for `{ name: 1 }` and `{ 'name': 1 }`. */
export function keyName(property: AnyNode): string | null {
  const key = property.key;
  if (!key) return null;
  return key.type === 'Identifier' ? key.name : typeof key.value === 'string' ? key.value : null;
}
