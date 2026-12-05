import rule from '../../../../src/eslint/services/no-global-fetch-stub.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const stub = 'pass recordedFetch(file) from @launchwrighthq/testing to the driver through its fetch option (spec 2.11)';

ruleTester().run('lw-test/no-global-fetch-stub', rule, {
  valid: ["vi.stubGlobal('navigator', {});", 'const driver = make({ fetch: recordedFetch(file) });', "import { x } from 'undici';"],
  invalid: [
    { code: "vi.stubGlobal('fetch', fake);", errors: [{ message: stub }] },
    { code: "vi.spyOn(globalThis, 'fetch');", errors: [{ message: stub }] },
    { code: "Object.defineProperty(globalThis, 'fetch', { value: fake });", errors: [{ message: stub }] },
    { code: 'globalThis.fetch = fake;', errors: [{ message: stub }] },
    { code: "import nock from 'nock';", errors: [{ message: 'remove nock; pass recordedFetch(file) from @launchwrighthq/testing to the driver (spec 2.11)' }] },
    { code: "import { http } from 'msw/node';", errors: [{ message: 'remove msw/node; pass recordedFetch(file) from @launchwrighthq/testing to the driver (spec 2.11)' }] },
  ],
});
