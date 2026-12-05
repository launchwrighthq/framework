import type { Rule } from 'eslint';
import { keyName, numberValue, type AnyNode } from './ast.mts';

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      port: 'listen on port 0 and read the assigned port, or take the registry port from config (spec 2.14)',
    },
  },
  create(context) {
    return {
      Property(node) {
        if (keyName(node as AnyNode) !== 'port') return;
        const value = numberValue(node.value as AnyNode);
        if (value !== null && value > 0) context.report({ node, messageId: 'port' });
      },
      CallExpression(node) {
        const callee = node.callee as AnyNode;
        const name = callee.type === 'MemberExpression' ? callee.property?.name : null;
        if (name !== 'listen') return;
        const value = numberValue(node.arguments[0] as AnyNode);
        if (value !== null && value > 0) context.report({ node, messageId: 'port' });
      },
    };
  },
};

export default rule;
