import type { Rule } from 'eslint';
import { numberValue, type AnyNode } from './ast.mts';

const isPromise = (n: AnyNode) =>
  n.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Promise';

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      wait: 'replace the wait with clock.advance({{ms}}) from fakeClock() (rule T7)',
      sleep: 'replace sleep() with clock.advance(ms) from fakeClock() (rule T7)',
    },
  },
  create(context) {
    let promiseDepth = 0;
    return {
      NewExpression(node) {
        if (isPromise(node as AnyNode)) promiseDepth++;
      },
      'NewExpression:exit'(node: Rule.Node) {
        if (isPromise(node as AnyNode)) promiseDepth--;
      },
      CallExpression(node) {
        const callee = node.callee as AnyNode;
        if (callee.type !== 'Identifier') return;
        if (callee.name === 'setTimeout' && promiseDepth > 0) {
          const ms = numberValue(node.arguments[1] as AnyNode);
          context.report({ node, messageId: 'wait', data: { ms: ms === null ? 'ms' : String(ms) } });
        } else if (callee.name === 'sleep') {
          context.report({ node, messageId: 'sleep' });
        }
      },
    };
  },
};

export default rule;
