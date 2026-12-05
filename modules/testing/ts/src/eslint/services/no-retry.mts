import type { Rule } from 'eslint';
import { dottedName, isTestCall, keyName, type AnyNode } from './ast.mts';

/**
 * True when `object` holds runner options: an option argument of a test or `describe` call, the
 * argument of `vi.setConfig`, or the `test` section of a config. A `retry` key elsewhere is data,
 * such as the retry time of a channel result.
 */
function runnerOptions(object: AnyNode): boolean {
  const parent = object.parent as AnyNode | undefined;
  if (!parent) return false;
  if (parent.type === 'CallExpression' && parent.arguments.includes(object)) {
    const callee = parent.callee as AnyNode;
    const name = dottedName(callee.type === 'CallExpression' ? callee.callee : callee) ?? '';
    const suite = name.split('.')[0] === 'describe';
    return name === 'vi.setConfig' || ((isTestCall(parent) || suite) && parent.arguments.indexOf(object) > 0);
  }
  return parent.type === 'Property' && keyName(parent) === 'test';
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      retry: 'remove retry; fix the flake at its cause and prove it with lw test <file> --repeat 20 --stress (spec 2.14)',
    },
  },
  create(context) {
    return {
      Property(node) {
        if (keyName(node as AnyNode) !== 'retry') return;
        const value = node.value as AnyNode;
        if (value.type === 'Literal' && value.value === 0) return;
        if (!runnerOptions((node as AnyNode).parent as AnyNode)) return;
        context.report({ node, messageId: 'retry' });
      },
    };
  },
};

export default rule;
