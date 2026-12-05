import rule from '../../../../src/eslint/services/no-retry.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const message = 'remove retry; fix the flake at its cause and prove it with lw test <file> --repeat 20 --stress (spec 2.14)';

ruleTester().run('lw-test/no-retry', rule, {
  valid: [
    "it('runs once as usual', () => {});",
    "it('has options here', { meta: {} }, () => {});",
    'const config = { timeout: 1 };',
    'expect(config.test).toMatchObject({ retry: 0 });',
    // A retry time in the data of the code under test is no runner option.
    "const answer = { retry: 1000, reason: 'HTTP 429' };",
    "expect(result).toEqual({ retry: 7000, reason: 'HTTP 429' });",
  ],
  invalid: [
    { code: "it('retries on failure here', { retry: 2 }, () => {});", errors: [{ message }] },
    { code: "describe('group with retry', { retry: 1 }, () => {});", errors: [{ message }] },
    { code: 'vi.setConfig({ retry: 3 });', errors: [{ message }] },
    { code: 'export default { test: { retry: 2 } };', errors: [{ message }] },
  ],
});
