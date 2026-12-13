// The sign-out button of the sidebar footer ends the session and opens the sign-in route. The
// next `GET /v1/console/me` with the old session cookie then answers 401.
import { expect, test } from '@launchwrighthq/testing/playwright/test';

test('signs the operator out from the sidebar footer', async ({ page }) => {
  const signedIn = await page.goto('/__e2e/sign-in');
  const { token } = (await signedIn?.json()) as { token: string };

  await page.goto('/');
  await page.getByTestId('console-operator').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in(\?|$)/);

  const me = await page.request.get('/v1/console/me', { headers: { cookie: `__Host-lw_session=${token}` } });
  expect(me.status()).toBe(401);
});
