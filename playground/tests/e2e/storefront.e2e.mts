import type { Page } from '@playwright/test';
import { checkoutAttributes } from '@launchwrighthq/payment-relay/browser';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { productX, sampleStore } from '../../examples/storefront.mts';
import { recordedStorefront } from '../support/storefront.mts';

let current: Awaited<ReturnType<typeof sampleStore>> | undefined;

async function startStore(...args: Parameters<typeof sampleStore>) {
  current = await sampleStore(...args);
  return current;
}

test.afterEach(async () => {
  const running = current;
  current = undefined;
  if (running) await new Promise<void>((resolve) => running.server.close(() => resolve()));
});

async function openReceipt(page: Page) {
  const tab = page.context().waitForEvent('page');
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  const receipt = await tab;
  await expect(receipt.getByRole('heading', { name: 'Payment confirmed' })).toBeVisible();
  expect(await receipt.evaluate(() => window.opener === null && document.referrer === '')).toBe(true);
  return receipt;
}

test('reviews Product X and checks payment in both tabs', async ({ page }) => {
  const { origin, payment } = await startStore();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(origin + '/storefront');
  await expect(page.getByRole('heading', { name: 'Product X' })).toBeVisible();
  await expect(page.getByText('USD 12.00')).toBeVisible();
  await expect(page.locator('img')).toHaveAttribute('src', origin + '/sample-x.svg');
  await page.getByRole('link', { name: 'Review plan' }).click();
  await expect(page.getByText('Your plan renews every 30 days.', { exact: false })).toBeVisible();
  const action = await page.locator('form').getAttribute('action');
  expect(payment!.checkouts.size).toBe(0);
  const receipt = await openReceipt(page);
  await expect(page.getByRole('heading', { name: 'Payment confirmed' })).toBeVisible();
  const reopen = await page.request.post(action!, { maxRedirects: 0 });
  expect(reopen.status()).toBe(303);
  expect(reopen.headers().location).toBe(receipt.url());
  expect(payment!.checkouts.size).toBe(1);
  await receipt.getByRole('link', { name: 'Return to store' }).click();
  await expect(receipt).toHaveURL(origin + '/');
});

test('shows replacement terms without renewal copy or horizontal scrolling', async ({ page }) => {
  const title = 'Example '.repeat(24).trim();
  const { origin, payment } = await startStore({
    key: 'example', title, returnPath: '/home', artwork: 'sample-circle.svg',
    plans: [{ key: 'single', title: 'Single', currency: 'JPY', minor: '750', billing: { kind: 'one_time' } }],
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(origin);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.locator('img')).toHaveAttribute('src', origin + '/sample-circle.svg');
  expect(await page.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole('link', { name: 'Review plan' }).click();
  await expect(page.getByText('JPY 750')).toBeVisible();
  await expect(page.getByText(/renews/)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const receipt = await openReceipt(page);
  await expect(receipt.getByRole('heading', { name: title })).toBeVisible();
  await expect(receipt.getByText('JPY 750')).toBeVisible();
  await expect(receipt.getByRole('link', { name: 'Return to store' })).toHaveAttribute('href', origin + '/home');
  const [saved] = [...payment!.checkouts.values()];
  expect(saved?.input).toMatchObject({ title, amount: { minor: 750n, currency: 'JPY' } });
});

test('offers another check after a timeout and recovers a failed payment', async ({ page }) => {
  const { origin, payment } = await startStore();
  await page.clock.install();
  await page.route('**/status/*', (route) => route.fulfill({ json: { status: 'pending' } }));
  await page.goto(origin);
  await page.getByRole('link', { name: 'Review plan' }).click();
  const first = await openReceipt(page);
  await first.close();
  await expect(page.getByRole('button', { name: 'Reopen checkout' })).toBeVisible();
  await page.clock.fastForward(61_000);
  await expect(page.getByRole('heading', { name: 'Still waiting' })).toBeVisible();
  const tab = page.context().waitForEvent('page');
  await page.getByRole('button', { name: 'Reopen checkout' }).click();
  await expect((await tab).getByRole('heading', { name: 'Payment confirmed' })).toBeVisible();
  expect(payment!.checkouts.size).toBe(1);
  await page.clock.fastForward(61_000);
  await page.route('**/status/*', (route) => route.fulfill({ json: { status: 'failed' } }));
  await page.getByRole('button', { name: 'Check payment status' }).click();
  await expect(page.getByRole('heading', { name: 'Payment failed' })).toBeVisible();
  await page.getByRole('link', { name: 'Review plan' }).click();
  await expect(page.getByRole('heading', { name: 'Review your plan' })).toBeVisible();
});

for (const provider of ['whop', 'stripe'] as const) {
  test('checks Product X against the recorded ' + provider + ' subscription', async ({ page }) => {
    const recording = recordedStorefront(provider);
    const { origin } = await startStore(productX, recording);
    await page.goto(origin);
    await expect(page.getByRole('heading', { name: productX.title })).toBeVisible();
    await expect(page.getByText('every 30 days')).toBeVisible();
    await page.getByRole('link', { name: 'Review plan' }).click();
    await expect(page.getByText('USD 12.00')).toBeVisible();
    await expect(page.getByText(/renews every 30 days/)).toBeVisible();
    const receipt = await openReceipt(page);
    await expect(receipt.getByRole('heading', { name: productX.title })).toBeVisible();
    await expect(receipt.getByText('Standard, every 30 days')).toBeVisible();
    expect(recording.remaining()).toBe(0);
  });
}

test('preserves the consumer origin on a cross-origin browser submission', async ({ page }) => {
  const { origin } = await startStore();
  await page.goto(origin);
  await page.getByRole('link', { name: 'Review plan' }).click();
  const action = await page.locator('form').getAttribute('action');
  const consumer = origin.replace('127.0.0.1', 'localhost');
  const attrs = checkoutAttributes(action!, origin, consumer);
  await page.route(consumer + '/orders', (route) => route.fulfill({
    contentType: 'text/html', headers: { 'referrer-policy': 'strict-origin' },
    body: `<form action="${attrs.action}" method="${attrs.method}" target="${attrs.target}" rel="${attrs.rel}"><button>Pay</button></form>`,
  }));
  await page.goto(consumer + '/orders');
  const submitted = page.context().waitForEvent('request', (req) => req.url() === action);
  const tab = page.context().waitForEvent('page');
  await page.getByRole('button', { name: 'Pay' }).click();
  expect(await (await submitted).headerValue('origin')).toBe(consumer);
  const receipt = await tab;
  await expect(receipt.getByRole('heading', { name: 'Payment confirmed' })).toBeVisible();
  expect(await receipt.evaluate(() => window.opener === null)).toBe(true);
});

test('rejects a tampered receipt without showing the saved price', async ({ page }) => {
  const { origin } = await startStore();
  await page.goto(origin + '/return/invalid');
  await expect(page.getByRole('heading', { name: 'Link unavailable' })).toBeVisible();
  await expect(page.getByRole('link')).toHaveCount(0);
  await expect(page.getByText('USD 12.00')).toHaveCount(0);
});
