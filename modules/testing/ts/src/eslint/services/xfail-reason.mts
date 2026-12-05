import type { Rule } from 'eslint';
import { dottedName, keyName, staticText, type AnyNode } from './ast.mts';

const REASON = /^[A-Z][A-Za-z0-9.-]*: \S/;

function reasonOf(options: AnyNode | undefined): AnyNode | null {
  if (options?.type !== 'ObjectExpression') return null;
  const meta = options.properties.find((p: AnyNode) => keyName(p) === 'meta');
  if (meta?.value?.type !== 'ObjectExpression') return null;
  return meta.value.properties.find((p: AnyNode) => keyName(p) === 'reason')?.value ?? null;
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      missing: "add { meta: { reason: 'SPEC-ID: text' } } as the second argument of it.fails (spec 2.13)",
      format: "write the reason as 'SPEC-ID: text', for example 'R12: refund keeps the idempotency key' (spec 2.13)",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = dottedName(node.callee as AnyNode);
        if (name !== 'it.fails' && name !== 'test.fails') return;
        const reason = reasonOf(node.arguments[1] as AnyNode | undefined);
        if (reason === null) {
          context.report({ node, messageId: 'missing' });
          return;
        }
        const text = staticText(reason);
        if (text !== null && !REASON.test(text)) context.report({ node: reason as Rule.Node, messageId: 'format' });
      },
    };
  },
};

export default rule;
