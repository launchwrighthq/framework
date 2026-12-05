import type { Rule } from 'eslint';
import { dottedName, keyName, type AnyNode } from './ast.mts';

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      bare: 'call fakeTimers() from @launchwrighthq/testing; faking setImmediate and nextTick breaks undici and promises (spec 2.9.4)',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (dottedName(node.callee as AnyNode) !== 'vi.useFakeTimers') return;
        const options = node.arguments[0] as AnyNode | undefined;
        const hasToFake =
          options?.type === 'ObjectExpression' && options.properties.some((p: AnyNode) => keyName(p) === 'toFake');
        if (!hasToFake) context.report({ node, messageId: 'bare' });
      },
    };
  },
};

export default rule;
