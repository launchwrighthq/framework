import type { Rule } from 'eslint';
import { dottedName, staticText, type AnyNode } from './ast.mts';

const GLOBAL_OBJECTS = new Set(['globalThis', 'global', 'window', 'self']);
const GLOBALS =new Set(['globalThis.fetch', 'global.fetch', 'window.fetch', 'self.fetch']);

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      stub: 'pass recordedFetch(file) from @launchwrighthq/testing to the driver through its fetch option (spec 2.11)',
      library: 'remove {{name}}; pass recordedFetch(file) from @launchwrighthq/testing to the driver (spec 2.11)',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = dottedName(node.callee as AnyNode);
        const args = node.arguments as AnyNode[];
        if (name === 'vi.stubGlobal' && staticText(args[0]) === 'fetch') {
          context.report({ node, messageId: 'stub' });
        } else if (
          (name === 'vi.spyOn' || name === 'Object.defineProperty') &&
          args[0] !== undefined &&
          GLOBAL_OBJECTS.has(dottedName(args[0]) ?? '') &&
          staticText(args[1]) === 'fetch'
        ) {
          context.report({ node, messageId: 'stub' });
        }
      },
      AssignmentExpression(node) {
        const name = dottedName(node.left as AnyNode);
        if (name !== null && GLOBALS.has(name)) context.report({ node, messageId: 'stub' });
      },
      ImportDeclaration(node) {
        const source = String(node.source.value);
        if (source === 'nock' || source === 'msw' || source.startsWith('msw/')) {
          context.report({ node, messageId: 'library', data: { name: source } });
        }
      },
    };
  },
};

export default rule;
