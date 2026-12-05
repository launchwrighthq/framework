import rule from '../../../../src/eslint/services/no-cleanup-in-body.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const message = 'move this cleanup into afterEach so it runs when the test fails (spec 2.14)';

ruleTester().run('lw-test/no-cleanup-in-body', rule, {
  valid: [
    "it('closes in teardown only', () => { run(); });",
    "afterEach(() => { vi.restoreAllMocks(); });",
    "it('closes in the middle of it', () => { server.close(); expect(1).toBe(1); });",
  ],
  invalid: [
    { code: "it('restores at the end', () => { run(); vi.restoreAllMocks(); });", errors: [{ message }] },
    { code: "it('closes at the end', async () => { run(); await server.close(); });", errors: [{ message }] },
    { code: "it('unstubs at the end', () => { run(); vi.unstubAllGlobals(); });", errors: [{ message }] },
  ],
});
