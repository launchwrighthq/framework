import rule from '../../../../src/eslint/services/title.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const short = 'write the title as a sentence of at least 4 words that states one behaviour (spec 2.14)';

ruleTester().run('lw-test/title', rule, {
  valid: [
    "it('refuses a seed that is not a number', () => {});",
    "it.each([1, 2])('adds %s to the total', () => {});",
    "describe('x', () => {}); it(name, () => {});",
  ],
  invalid: [
    { code: "it('works', () => {});", errors: [{ message: 'remove "works" from the title and state the behaviour as a plain sentence (spec 2.14)' }] },
    { code: "it('should refuse a bad seed', () => {});", errors: [{ message: 'remove "should" from the title and state the behaviour as a plain sentence (spec 2.14)' }] },
    { code: "test('refuses a seed', () => {});", errors: [{ message: short }] },
    { code: "it.each([1])('adds one', () => {});", errors: [{ message: short }] },
  ],
});
