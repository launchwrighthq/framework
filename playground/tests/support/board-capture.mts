// The capture of a playground screen for a review beside its board. With LW_BOARD_CAPTURES set to a
// folder, `capture` saves `built-<board>.png` there. Without it, `capture` does nothing.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

/** The size of a board, in CSS pixels. */
export const BOARD = { width: 1440, height: 900 } as const;
export const CAPTURES = process.env['LW_BOARD_CAPTURES'] ?? '';

// Text, not a function: the TypeScript loader adds a helper call that the page does not have.
const TWO_FRAMES = 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))';

/** The sticky sidebar is 100vh tall, so the viewport takes the page height before the capture. */
export async function capture(page: Page, board: string): Promise<void> {
  if (CAPTURES === '') return;
  const height = (await page.evaluate('document.documentElement.scrollHeight')) as number;
  await page.setViewportSize({ width: BOARD.width, height: Math.max(height, BOARD.height) });
  await page.evaluate(TWO_FRAMES);
  await mkdir(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `built-${board}.png`), fullPage: true, animations: 'disabled' });
}
