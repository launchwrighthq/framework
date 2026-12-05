import type { Rule } from 'eslint';
import { dottedName, type AnyNode } from './ast.mts';

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      random: 'use seededRandom() from @launchwrighthq/testing; the seed is the run seed (spec 2.9.5)',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (dottedName(node.callee as AnyNode) === 'Math.random') context.report({ node, messageId: 'random' });
      },
    };
  },
};

export default rule;
