import type { Rule, Scope } from 'eslint';
import { dottedName, type AnyNode } from './ast.mts';

const ROOTS = new Set(['it', 'test', 'describe']);
const TABLES = new Set(['each', 'for']);

/** True for `it.each`, `it.for`, `describe.each`, `it.concurrent.each` and the like. */
function isTable(name: string | null): boolean {
  const parts = name?.split('.') ?? [];
  return TABLES.has(parts[parts.length - 1] ?? '') && ROOTS.has(parts[0] ?? '');
}

/** The array literal behind `node`: the node itself, or the `const` that a name refers to. */
function arrayOf(node: AnyNode | undefined, scope: Scope.Scope): AnyNode | null {
  let at: AnyNode | undefined = node;
  while (at?.type === 'TSAsExpression' || at?.type === 'TSSatisfiesExpression') at = at.expression;
  if (at?.type === 'ArrayExpression') return at;
  if (at?.type !== 'Identifier') return null;
  for (let s: Scope.Scope | null = scope; s !== null; s = s.upper) {
    const variable = s.set.get(at.name);
    if (variable === undefined) continue;
    const def = variable.defs[0]?.node as AnyNode | undefined;
    const constant = def?.type === 'VariableDeclarator' && (def.parent as AnyNode | undefined)?.kind === 'const';
    return constant ? arrayOf(def.init, s) : null;
  }
  return null;
}

/** The rows of a template table: its non-empty lines after the heading line. */
function templateRows(node: AnyNode): number {
  const text = (node.quasis as AnyNode[]).map((q) => q.value.raw as string).join('${}');
  return Math.max(0, text.split('\n').filter((line) => line.trim() !== '').length - 1);
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [{ type: 'object', properties: { max: { type: 'integer', minimum: 1 } }, additionalProperties: false }],
    messages: {
      rows: 'use sweep(cases, fn) from @launchwrighthq/testing for a table of more than {{max}} rows; this table has {{rows}} (spec 2.14)',
    },
  },
  create(context) {
    const max = (context.options[0] as { max?: number } | undefined)?.max ?? 12;
    const check = (node: Rule.Node, rows: number): void => {
      if (rows > max) context.report({ node, messageId: 'rows', data: { max: String(max), rows: String(rows) } });
    };
    return {
      CallExpression(node) {
        if (!isTable(dottedName(node.callee as AnyNode))) return;
        const table = arrayOf(node.arguments[0] as AnyNode | undefined, context.sourceCode.getScope(node));
        if (table !== null && !(table.elements as AnyNode[]).some((e) => e?.type === 'SpreadElement')) check(node, table.elements.length);
      },
      TaggedTemplateExpression(node) {
        if (isTable(dottedName(node.tag as AnyNode))) check(node, templateRows(node.quasi as AnyNode));
      },
    };
  },
};

export default rule;
