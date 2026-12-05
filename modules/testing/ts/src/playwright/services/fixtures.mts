// `@launchwrighthq/testing/playwright/test`: the Playwright `test` of the e2e tier. Its `baseURL` is
// the app server of the worker that runs the test.
import { test as base } from '@playwright/test';
import { baseUrlFor } from './servers.mts';

export const test = base.extend({
  baseURL: async ({ baseURL }, use, testInfo) => {
    await use(baseUrlFor(testInfo.parallelIndex, process.env, baseURL));
  },
});

export { expect } from '@playwright/test';
