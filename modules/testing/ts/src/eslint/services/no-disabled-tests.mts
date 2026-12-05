// `vitest/no-disabled-tests` with the fixes in its messages. The upstream messages say
// "use .todo() instead", and `lw-test/no-skip` and the skip guard refuse a todo.
import type { Rule } from 'eslint';
import { SKIP_FIX } from './no-skip.mts';

/** The upstream rule with the `disabledSuite` and `disabledTest` messages that name an allowed fix. */
export function noDisabledTests(upstream: Rule.RuleModule): Rule.RuleModule {
  return {
    ...upstream,
    meta: {
      ...upstream.meta,
      messages: {
        ...upstream.meta?.messages,
        disabledSuite: `Disabled test suite; ${SKIP_FIX}`,
        disabledTest: `Disabled test; ${SKIP_FIX}`,
      },
    },
  };
}
