import type { Rule } from 'eslint';
import { dottedName, type AnyNode } from './ast.mts';

const ROOTS = new Set(['it', 'test', 'describe', 'suite']);
const MEMBERS = new Set(['skip', 'skipIf', 'runIf', 'todo']);
const CONTEXTS = new Set(['ctx', 'context']);

/** The fixes for a skipped or disabled test. */
export const SKIP_FIX = "fix the cause, move the test to the live tier, or use it.fails with { meta: { reason: 'SPEC-ID: text' } } (spec 2.13)";

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      skip: `remove {{what}}; ${SKIP_FIX}`,
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = dottedName(node.callee as AnyNode);
        if (name === null) return;
        const [root, member, ...rest] = name.split('.');
        if (rest.length > 0 || member === undefined) return;
        if (ROOTS.has(root ?? '') && MEMBERS.has(member)) {
          context.report({ node, messageId: 'skip', data: { what: name } });
        } else if (CONTEXTS.has(root ?? '') && member === 'skip') {
          context.report({ node, messageId: 'skip', data: { what: `${name}()` } });
        }
      },
    };
  },
};

export default rule;
