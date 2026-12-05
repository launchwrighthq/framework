import type { Rule } from 'eslint';
import { lwTestPlugin } from '../../../../src/eslint/index.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const FIX = "fix the cause, move the test to the live tier, or use it.fails with { meta: { reason: 'SPEC-ID: text' } } (spec 2.13)";
const rule = lwTestPlugin.rules?.['no-disabled-tests'] as Rule.RuleModule;

ruleTester().run('lw-test/no-disabled-tests', rule, {
  valid: ["it('runs as usual here', () => {});", "describe('x', () => {});"],
  invalid: [
    { code: "xit('is hidden from here', () => {});", errors: [{ message: `Disabled test; ${FIX}` }] },
    { code: "xdescribe('hidden group here', () => {});", errors: [{ message: `Disabled test suite; ${FIX}` }] },
    { code: "it('is hidden from here', { skip: true }, () => {});", errors: [{ message: `Disabled test; ${FIX}` }] },
  ],
});
