// Partner domains and landings in the browser, with the landings seed for the partner and for an
// operator: the Domains page with the live partner domain, the Landings tab with the live and the
// in-review landing, the builder of the seeded draft with the moments of the fake model, the link
// dialog of the landing link, and the landing page of the link drawn from its page JSON.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page } from '@playwright/test';
import { EPISODES } from '../../apps/api/src/domain/partners/registries.mts';
import { fixtureConsole, landingsPartner, signInOperator } from '../support/e2e-console.mts';
import { HOOKS, LANDING_LINK } from '../support/landings-seed.mts';

const [LIVE, IN_REVIEW, DRAFT] = EPISODES;

/** Checks the seeded domain row: the partner hostname, live. */
async function expectDomains(page: Page, slug: string): Promise<void> {
  const row = page.getByRole('row', { name: new RegExp(`${slug}\\.listen\\.test`) });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Live');
}

/** Checks the gallery: the live landing of episode 1 and the landing of episode 2 in review. */
async function expectGallery(page: Page): Promise<void> {
  const gallery = page.getByRole('list', { name: 'Landings' });
  await expect(gallery.getByRole('button', { name: `Open ${LIVE.title}` })).toBeVisible();
  await expect(gallery.getByRole('button', { name: `Open ${IN_REVIEW.title}` })).toContainText('In review');
}

test('shows the Domains page and the Landings tab to the partner', async ({ page }) => {
  const seeded = await landingsPartner(page);
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  const origin = new URL(page.url()).origin;
  await page.goto(`${origin}/domains`);
  await expectDomains(page, seeded.slug);
  await page.goto(`${origin}/links/landings`);
  await expectGallery(page);
});

test('shows the same domains and landings to an operator through the partner tabs', async ({ page }) => {
  const seeded = await landingsPartner(page);
  await signInOperator(page);
  await page.goto(`/partners/${seeded.slug}/domains`);
  await expectDomains(page, seeded.slug);
  await page.goto(`/partners/${seeded.slug}/links?view=landings`);
  await expectGallery(page);
});

test('opens the seeded builder draft at the moments that the fake model proposed', async ({ page }) => {
  const seeded = await landingsPartner(page);
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  await page.goto(`${new URL(page.url()).origin}/links/landings`);
  await page.getByRole('button', { name: `Open ${DRAFT.title}` }).click();
  await page.getByRole('button', { name: 'Continue' }).first().click();
  await expect(page.getByRole('heading', { name: 'New landing' })).toBeVisible();
  // The fake model proposed three moments, one per beat of the generic template; the table has no header row.
  await expect(page.getByRole('table', { name: 'Moments' }).getByRole('row')).toHaveCount(3);
});

test('shows the landing fields in the link dialog of the landing link', async ({ page }) => {
  const seeded = await landingsPartner(page);
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  await page.goto(`${new URL(page.url()).origin}/links`);
  await page.getByRole('row', { name: new RegExp(LANDING_LINK) }).getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: `Edit ${LANDING_LINK}` });
  await expect(dialog.getByRole('group', { name: 'Type' }).getByRole('button', { name: 'Landing' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('group', { name: 'Button opens' })).toBeVisible();
  await expect(dialog.getByLabel('Domain')).toBeVisible();
});

test('draws the landing page of the landing link from its page JSON', async ({ page }) => {
  const seeded = await landingsPartner(page);
  if (seeded.landingSlug === null) throw new Error('the landings seed gave no landing slug');
  await fixtureConsole(page);
  await signInOperator(page);
  await page.goto(`/e2e-landing?slug=${seeded.landingSlug}`);
  // The hero and the closing both carry the title of the episode; the hero comes first.
  const hero = page.getByRole('region', { name: LIVE.title }).first();
  await expect(hero).toBeVisible();
  // The visitor gets variant a or b, so the hook is the first line of one of the two.
  await expect(hero.getByRole('heading', { level: 1 })).toContainText(new RegExp(Object.values(HOOKS).map((h) => h[0]).join('|')));
});

test('shows the address of the landing link on its link domain', async ({ page }) => {
  const seeded = await landingsPartner(page);
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  await page.goto(`${new URL(page.url()).origin}/links`);
  await page.getByRole('row', { name: new RegExp(LANDING_LINK) }).getByRole('button', { name: `All addresses of ${LANDING_LINK}` }).click();
  // The playground sets no web origin, so the domain gives the proxied Mini App address `/go/<token>/app`.
  const addresses = page.getByRole('dialog', { name: `Addresses of ${LANDING_LINK}` }).getByRole('list', { name: 'Addresses' });
  await expect(addresses.locator('code').filter({ hasText: /\/app$/ })).toHaveText(new RegExp(`^https://${seeded.slug}\\.listen\\.test/go/[^/]+/app$`));
});
