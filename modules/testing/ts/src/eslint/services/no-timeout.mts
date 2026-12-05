import type { Rule } from 'eslint';
import { dottedName, isTestCall, keyName, type AnyNode } from './ast.mts';

const HOOKS = new Set(['beforeAll', 'afterAll', 'beforeEach', 'afterEach']);
const SUITES = new Set(['describe', 'suite']);

/** True for `describe(...)`, `describe.concurrent(...)` and `describe.each(rows)(...)`. */
function isSuiteCall(node: AnyNode): boolean {
  const callee: AnyNode = node.callee.type === 'CallExpression' ? node.callee.callee : node.callee;
  return SUITES.has(dottedName(callee)?.split('.')[0] ?? '');
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      timeout: 'remove the timeout; the preset sets 60 s per test and 120 s per hook (rule T3)',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = dottedName(node.callee as AnyNode);
        const args = node.arguments as AnyNode[];
        if (name === 'vi.setConfig') {
          const props: AnyNode[] = args[0]?.type === 'ObjectExpression' ? args[0].properties : [];
          if (props.some((p) => /^(testTimeout|hookTimeout)$/.test(keyName(p) ?? ''))) {
            context.report({ node, messageId: 'timeout' });
          }
          return;
        }
        if (name === 'vi.setTimeout') {
          context.report({ node, messageId: 'timeout' });
          return;
        }
        const hook = name !== null && HOOKS.has(name);
        if (!hook && !isTestCall(node as AnyNode) && !isSuiteCall(node as AnyNode)) return;
        for (const arg of args.slice(1)) {
          if (arg.type === 'Literal' && typeof arg.value === 'number') {
            context.report({ node: arg as Rule.Node, messageId: 'timeout' });
          } else if (arg.type === 'ObjectExpression' && arg.properties.some((p: AnyNode) => keyName(p) === 'timeout')) {
            context.report({ node: arg as Rule.Node, messageId: 'timeout' });
          }
        }
      },
    };
  },
};

export default rule;
