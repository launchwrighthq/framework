import type { Rule } from 'eslint';
import { isTestCall, staticText } from './ast.mts';

const rule: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      short: 'write the title as a sentence of at least 4 words that states one behaviour (spec 2.14)',
      banned: 'remove "{{word}}" from the title and state the behaviour as a plain sentence (spec 2.14)',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isTestCall(node)) return;
        const first = node.arguments[0];
        if (!first) return;
        const title = staticText(first as never);
        if (title === null) return;
        const words = title.trim().split(/\s+/).filter(Boolean);
        const banned = words.find((w) => /^(should|works?)$/i.test(w));
        if (banned) context.report({ node: first, messageId: 'banned', data: { word: banned } });
        else if (words.length < 4) context.report({ node: first, messageId: 'short' });
      },
    };
  },
};

export default rule;
