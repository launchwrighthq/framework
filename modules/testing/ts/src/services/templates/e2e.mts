import type { TierTemplate } from './template.mts';

/** The `e2e` tier: one user flow in Playwright against the app server of the worker. TS only. */
export const e2eTemplate: TierTemplate = {
  tier: 'e2e',
  when: 'One user flow in Playwright against a running app on the port of the worker; no database that another worker shares.',
  ts: {
    path: 'tests/e2e/{{stem}}.e2e.mts',
    header: '',
    imports: ["import { expect, test } from '@launchwrighthq/testing/playwright/test';"],
    head: '',
    block: [
      "test('completes the {{stem}} flow in the browser', async ({ page }) => {",
      "  await page.goto('/');",
      "  await expect(page).toHaveTitle('replace with the title at the end of the {{stem}} flow');",
      '});',
    ].join('\n'),
    once: true,
  },
  py: null,
};
