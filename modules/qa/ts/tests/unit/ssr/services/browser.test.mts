// The local browser interface of the parity check. The typecheck assigns the real Playwright
// types to it, so a Playwright change that breaks the check fails the gate.
import type { Browser as PlaywrightBrowser } from '@playwright/test';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Browser, Playwright } from '../../../../src/ssr/services/browser.mts';

describe('Browser', () => {
  it('matches the real Playwright module and its Browser', async () => {
    const playwright: Playwright = await import('@playwright/test');
    expectTypeOf<PlaywrightBrowser>().toExtend<Browser>();
    expect(typeof playwright.chromium.launch).toBe('function');
  });
});
