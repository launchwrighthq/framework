import rule from '../../../../src/eslint/services/no-bare-fake-timers.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const message =
  'call fakeTimers() from @launchwrighthq/testing; faking setImmediate and nextTick breaks undici and promises (spec 2.9.4)';

ruleTester().run('lw-test/no-bare-fake-timers', rule, {
  valid: ['fakeTimers();', "vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });", 'vi.useRealTimers();'],
  invalid: [
    { code: 'vi.useFakeTimers();', errors: [{ message }] },
    { code: 'vi.useFakeTimers({ now: 0 });', errors: [{ message }] },
  ],
});
