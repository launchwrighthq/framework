import type { Rule } from 'eslint';
import { dottedName, type AnyNode } from './ast.mts';

const MOCKS = new Set(['vi.mock', 'vi.doMock']);

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      mock: 'replace vi.mock with a container binding: app.instance(TOKEN, fake) or an option of the driver (spec 2.14)',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = dottedName(node.callee as AnyNode);
        if (name !== null && MOCKS.has(name)) context.report({ node, messageId: 'mock' });
      },
    };
  },
};

export default rule;
