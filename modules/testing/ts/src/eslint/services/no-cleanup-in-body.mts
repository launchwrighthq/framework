import type { Rule } from 'eslint';
import { dottedName, isFunction, isTestCall, type AnyNode } from './ast.mts';

function isCleanup(call: AnyNode): boolean {
  const name = dottedName(call.callee);
  if (name === null) return false;
  if (/^vi\.(restoreAllMocks|unstub\w*)$/.test(name)) return true;
  return name.endsWith('.close') && call.arguments.length === 0;
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      cleanup: 'move this cleanup into afterEach so it runs when the test fails (spec 2.14)',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isTestCall(node as AnyNode)) return;
        const fn = (node.arguments as AnyNode[]).find(isFunction);
        if (!fn || fn.body.type !== 'BlockStatement') return;
        const statements: AnyNode[] = fn.body.body;
        if (statements.length < 2) return;
        const last = statements[statements.length - 1];
        if (!last || last.type !== 'ExpressionStatement') return;
        let expression: AnyNode = last.expression;
        if (expression.type === 'AwaitExpression') expression = expression.argument;
        if (expression.type === 'CallExpression' && isCleanup(expression)) {
          context.report({ node: last as Rule.Node, messageId: 'cleanup' });
        }
      },
    };
  },
};

export default rule;
