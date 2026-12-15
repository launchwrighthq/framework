// The Realtime page in the browser, with the realtime seed: the partner program and presence beats
// of three of its users, two on episode 1 and one on episode 2 (`realtime-seed.mts`). The partner
// sees the page in its console, and an operator sees the same panel on the Realtime tab.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page } from '@playwright/test';
import { EPISODES } from '../../apps/api/src/domain/partners/registries.mts';
import { programPartner, signInOperator } from '../support/e2e-console.mts';
import { ONLINE } from '../support/realtime-seed.mts';

const [FIRST, SECOND] = EPISODES;
const on = (key: string): number => ONLINE.filter((o) => o.episode === key).length;

/** Checks the counts of the seed and the Content now rows of the podcast provider. */
async function expectSeeded(page: Page): Promise<void> {
  const now = page.getByRole('group', { name: 'Users online' }).getByRole('region', { name: 'Online now' });
  await expect(now.locator('.lw-partners-tile-value')).toHaveText(String(ONLINE.length));
  const content = page.getByRole('list', { name: 'Content now' });
  await expect(content.getByRole('listitem').filter({ hasText: FIRST.title })).toContainText(`${on(FIRST.key)} users`);
  await expect(content.getByRole('listitem').filter({ hasText: SECOND.title })).toContainText(`${on(SECOND.key)} users`);
}

test('shows the online users of the partner and the episodes they play on the Realtime page', async ({ page }) => {
  const seeded = await programPartner(page, { realtime: true });
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  await page.goto(`${new URL(page.url()).origin}/realtime`);
  await expect(page.getByRole('heading', { name: 'Realtime', level: 1 }).first()).toBeVisible();
  await expectSeeded(page);
});

test('shows the same realtime figures to an operator on the Realtime tab of the partner', async ({ page }) => {
  const seeded = await programPartner(page, { realtime: true });
  await signInOperator(page);
  await page.goto(`/partners/${seeded.slug}/realtime`);
  await expect(page.getByRole('tab', { name: 'Realtime', selected: true })).toBeVisible();
  await expectSeeded(page);
});
