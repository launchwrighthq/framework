// The static loading screen of the console page, before the app JavaScript runs: it shows the brand
// in the theme that the header switch stored.
import { expect, test } from '@launchwrighthq/testing/playwright/test';

/** The other scheme than the stored theme, so only the stored choice can give the colours. */
test.use({ colorScheme: 'light' });

test('shows the loading screen in the stored theme with no app JavaScript', async ({ page }) => {
  await page.route((url) => url.pathname.startsWith('/src/'), (route) => route.abort());
  await page.goto('/');
  const loader = page.locator('main.lw-console-loader[data-static]');
  await expect(loader.locator('.lw-console-loader-name')).toHaveText('Playground');
  const ground = (): Promise<string> => loader.evaluate((el) => getComputedStyle(el).backgroundColor);
  const light = await ground();

  await page.evaluate(() => window.localStorage.setItem('lw-console-theme', 'dark'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(loader).toBeVisible();
  expect(await loader.evaluate((el) => getComputedStyle(el).colorScheme)).toBe('dark');
  expect(await ground()).not.toBe(light);
});
