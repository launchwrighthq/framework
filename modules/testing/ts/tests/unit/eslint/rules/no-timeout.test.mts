import rule from '../../../../src/eslint/services/no-timeout.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const message = 'remove the timeout; the preset sets 60 s per test and 120 s per hook (rule T3)';

ruleTester().run('lw-test/no-timeout', rule, {
  valid: ["it('keeps the default timeout', () => {});", 'beforeAll(async () => {});', 'vi.setConfig({ retry: 0 });'],
  invalid: [
    { code: "it('runs long enough here', () => {}, 5000);", errors: [{ message }] },
    { code: "it('runs long enough here', { timeout: 5000 }, () => {});", errors: [{ message }] },
    { code: 'beforeAll(async () => {}, 30000);', errors: [{ message }] },
    { code: "describe('Total', { timeout: 1e4 }, () => {});", errors: [{ message }] },
    { code: "describe('Total', () => {}, 1e4);", errors: [{ message }] },
    { code: "describe.each([1])('Total %s', () => {}, 1e4);", errors: [{ message }] },
    { code: 'vi.setConfig({ testTimeout: 1 });', errors: [{ message }] },
    { code: 'vi.setTimeout(10);', errors: [{ message }] },
  ],
});
