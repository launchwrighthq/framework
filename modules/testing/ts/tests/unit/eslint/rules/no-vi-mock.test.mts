import rule from '../../../../src/eslint/services/no-vi-mock.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const message = 'replace vi.mock with a container binding: app.instance(TOKEN, fake) or an option of the driver (spec 2.14)';

ruleTester().run('lw-test/no-vi-mock', rule, {
  valid: ['app.instance(TOKEN, fake);', 'vi.fn();', 'vi.spyOn(obj, "x");'],
  invalid: [
    { code: "vi.mock('../src/x.mts');", errors: [{ message }] },
    { code: "vi.doMock('../src/x.mts');", errors: [{ message }] },
  ],
});
