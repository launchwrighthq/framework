import rule from '../../../../src/eslint/services/no-skip.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const skip = (what: string) =>
  `remove ${what}; fix the cause, move the test to the live tier, or use it.fails with { meta: { reason: 'SPEC-ID: text' } } (spec 2.13)`;

ruleTester().run('lw-test/no-skip', rule, {
  valid: ["it('runs as usual here', () => {});", "describe('x', () => {});", 'it.each(rows)("adds %s here", () => {});', 'obj.skip();'],
  invalid: [
    { code: "it.skip('is hidden from here', () => {});", errors: [{ message: skip('it.skip') }] },
    { code: "describe.skipIf(cond)('hidden group here', () => {});", errors: [{ message: skip('describe.skipIf') }] },
    { code: "it.runIf(cond)('runs on a condition', () => {});", errors: [{ message: skip('it.runIf') }] },
    { code: "it.todo('write this later');", errors: [{ message: skip('it.todo') }] },
    { code: "test.skip('is hidden from here', () => {});", errors: [{ message: skip('test.skip') }] },
    { code: "suite.skip('is hidden from here', () => {});", errors: [{ message: skip('suite.skip') }] },
    { code: "it('skips from the context', (ctx) => { ctx.skip(); });", errors: [{ message: skip('ctx.skip()') }] },
  ],
});
