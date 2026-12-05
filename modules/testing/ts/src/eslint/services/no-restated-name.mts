import type { Rule } from 'eslint';
import { type AnyNode, isFunction, isTestCall, staticText } from './ast.mts';

/** Words that a restated comment may add without adding a fact. */
const FILLER_WORDS = new Set(['test', 'tests', 'it', 'should', 'a', 'an', 'the']);

function words(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !FILLER_WORDS.has(w)));
}

/**
 * True when every word of `text` is a word of `title`. Both sides are lowercased and split on
 * every character but a letter or a digit, and the words of `FILLER_WORDS` are dropped first.
 */
export function restates(text: string, title: string): boolean {
  const own = words(title);
  return [...words(text)].every((w) => own.has(w));
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      restated: 'the comment repeats the test title: delete it, or say what the title cannot, such as a reason, a unit or a source (spec 2.14)',
    },
  },
  create(context) {
    const source = context.sourceCode;
    return {
      CallExpression(node) {
        if (!isTestCall(node as AnyNode)) return;
        const title = staticText(node.arguments[0] as AnyNode | undefined);
        const fn = node.arguments.find((a) => isFunction(a as AnyNode)) as AnyNode | undefined;
        if (title === null || fn?.body.type !== 'BlockStatement') return;
        const first = fn.body.body[0];
        const leading = first ? source.getCommentsBefore(first) : source.getCommentsInside(fn.body);
        const head = leading[0];
        if (head?.loc && restates(leading.map((c) => c.value).join(' '), title)) {
          context.report({ loc: head.loc, messageId: 'restated' });
        }
      },
    };
  },
};

export default rule;
