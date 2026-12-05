import rule from '../../../../src/eslint/services/xfail-reason.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const missing = "add { meta: { reason: 'SPEC-ID: text' } } as the second argument of it.fails (spec 2.13)";
const format = "write the reason as 'SPEC-ID: text', for example 'R12: refund keeps the idempotency key' (spec 2.13)";

ruleTester().run('lw-test/xfail-reason', rule, {
  valid: [
    "it.fails('keeps the key on refund', { meta: { reason: 'R12: refund keeps the key' } }, () => {});",
    "it('passes as usual here', () => {});",
  ],
  invalid: [
    { code: "it.fails('keeps the key on refund', () => {});", errors: [{ message: missing }] },
    { code: "it.fails('keeps the key on refund', { meta: {} }, () => {});", errors: [{ message: missing }] },
    { code: "it.fails('keeps the key on refund', { meta: { reason: 'flaky' } }, () => {});", errors: [{ message: format }] },
  ],
});
