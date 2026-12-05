import type { Rule } from 'eslint';
import { baselinePath, loadBaseline } from './baseline.mts';
import { dottedName, type AnyNode } from './ast.mts';

const CLOCK_IMPLEMENTATION = 'modules/kernel/ts/src/services/clock.mts';

const isPromise = (n: AnyNode) =>
  n.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Promise';

/**
 * Source code reads time and waits through CLOCK. A file listed under `directTime`
 * in `tests-baseline.json` is exempt. The kernel clock implementation is exempt by rule.
 */
const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [{ type: 'object', properties: { ignoreBaseline: { type: 'boolean' } }, additionalProperties: false }],
    messages: {
      direct:
        'read time through CLOCK: inject Clock from @launchwrighthq/kernel and call clock.now(), clock.date() or clock.sleep(ms) instead of {{what}} (spec 2.9.4)',
    },
  },
  create(context) {
    const file = context.filename;
    const ignoreBaseline = (context.options[0] as { ignoreBaseline?: boolean } | undefined)?.ignoreBaseline === true;
    const baseline = loadBaseline(file);
    if (baseline !== null) {
      const path = baselinePath(baseline.root, file);
      if (path === CLOCK_IMPLEMENTATION || (!ignoreBaseline && baseline.directTime.has(path))) return {};
    }
    let promiseDepth = 0;
    const report = (node: Rule.Node, what: string) => context.report({ node, messageId: 'direct', data: { what } });
    return {
      NewExpression(node) {
        if (isPromise(node as AnyNode)) promiseDepth++;
        const callee = node.callee as AnyNode;
        if (callee.type === 'Identifier' && callee.name === 'Date' && node.arguments.length === 0) {
          report(node, 'new Date()');
        }
      },
      'NewExpression:exit'(node: Rule.Node) {
        if (isPromise(node as AnyNode)) promiseDepth--;
      },
      CallExpression(node) {
        const name = dottedName(node.callee as AnyNode);
        if (name === 'Date.now' || name === 'performance.now') report(node, `${name}()`);
        else if (name === 'setTimeout' && promiseDepth > 0) report(node, 'setTimeout as a sleep');
      },
    };
  },
};

export default rule;
