import rule from '../../../../src/eslint/services/no-real-sleep.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

ruleTester().run('lw-test/no-real-sleep', rule, {
  valid: [
    'await clock.advance(1200);',
    'setTimeout(done, 10);',
    'await clock.sleep(5);',
  ],
  invalid: [
    {
      code: 'await new Promise((r) => setTimeout(r, 1200));',
      errors: [{ message: 'replace the wait with clock.advance(1200) from fakeClock() (rule T7)' }],
    },
    {
      code: 'await new Promise((r) => setTimeout(r, ms));',
      errors: [{ message: 'replace the wait with clock.advance(ms) from fakeClock() (rule T7)' }],
    },
    { code: 'await sleep(50);', errors: [{ message: 'replace sleep() with clock.advance(ms) from fakeClock() (rule T7)' }] },
  ],
});
