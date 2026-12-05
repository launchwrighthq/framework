// The /__tg chat page in headless Chromium: /start, an inline callback button, a web_app button that
// opens the Mini App with initData signed for the persona, and a Stars payment.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { beforeAll, describe, expect, it } from 'vitest';
import { BotApi } from '../../../src/engine/index.mts';
import { verifyInitData } from '../../../src/miniapp/index.mts';
import { serveFakeTelegram } from '../../../src/testing/index.mts';
import { headlessShell } from '../../support/chromium.mts';
import { pollingBot } from '../../support/echo-bot.mts';
import { later, warmFetch } from '../../support/later.mts';

const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const PERSONAS = [
  { id: 'owner', telegramId: 5001, firstName: 'Grace' },
  { id: 'guest', telegramId: 5002, firstName: 'Gleb' },
];
const MINI_APP = '<!doctype html><title>Mini App</title><p id="launch"></p><script>document.getElementById("launch").textContent = location.hash.indexOf("tgWebAppData=") === -1 ? "no launch" : "launched";</script>';

const executablePath = headlessShell();

beforeAll(warmFetch);

/** A loopback Mini App: one page that says whether Telegram launch parameters are in the hash. */
async function serveMiniApp(): Promise<string> {
  const server = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(MINI_APP));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  later(() => {
    const closed = new Promise<void>((resolve, reject) => server.close((cause) => (cause ? reject(cause) : resolve())));
    server.closeAllConnections();
    return closed;
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/app`;
}

describe('the /__tg chat page', () => {
  it('sends /start, presses buttons and opens the Mini App signed for the persona', async () => {
    const fake = await serveFakeTelegram({ env: 'development', bots: [{ username: 'echo_bot', token: TOKEN }], personas: PERSONAS });
    later(() => fake.close());
    const appUrl = await serveMiniApp();
    const bot = pollingBot(new BotApi({ token: TOKEN, apiUrl: fake.url }), { appUrl });
    later(() => bot.stop());
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ executablePath });
    later(() => browser.close());
    const page = await browser.newPage();

    await page.goto(`${fake.url}/__tg?bot=echo_bot&persona=owner`);
    await expect(page.locator('[data-qa-chat="echo_bot:guest"]').textContent()).resolves.toBe('Gleb (guest)');
    await page.getByRole('textbox', { name: 'Message' }).fill('/start');
    await page.getByRole('button', { name: 'Send' }).click();
    const welcome = page.locator('[data-qa-from="bot"]', { hasText: 'Welcome, Grace' });
    await welcome.waitFor();

    await welcome.getByRole('button', { name: 'Ping' }).click();
    await page.getByRole('status').filter({ hasText: 'Pong' }).waitFor();
    await page.locator('[data-qa-from="bot"] [data-qa-text]', { hasText: /^pong$/ }).waitFor();

    const [popup] = await Promise.all([page.waitForEvent('popup'), welcome.getByRole('button', { name: 'Open app' }).click()]);
    await popup.waitForURL(/tgWebAppData=/);
    await expect(popup.locator('#launch').textContent()).resolves.toBe('launched');
    const launch = new URLSearchParams(new URL(popup.url()).hash.slice(1));
    const verified = verifyInitData(launch.get('tgWebAppData') ?? '', TOKEN);
    expect(verified.user).toMatchObject({ id: 5001, firstName: 'Grace' });
    expect(verified.queryId).not.toBe('');
    expect(() => verifyInitData(launch.get('tgWebAppData') ?? '', '123456:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB')).toThrow(expect.objectContaining({ code: 'telegram.initdata.signature' }));

    await page.getByRole('textbox', { name: 'Message' }).fill('/buy');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByRole('button', { name: 'Pay 5 Stars' }).click();
    await page.locator('[data-qa-invoice="gem-1"] [data-qa-paid]').waitFor();
    await page.locator('[data-qa-from="bot"] [data-qa-text]', { hasText: 'Thanks for gem-1' }).waitFor();
  });
});
