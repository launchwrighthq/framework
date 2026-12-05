// The dev fake Telegram host: initData that the server check accepts.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  devLaunchScript,
  devTelegramHost,
  fakeInitData,
  fakeLaunchHash,
  miniAppShell,
  parseInitData,
  readLaunchParams,
  signInitData,
  TELEGRAM_SDK_URL,
} from '../../../src/index.mts';
import { verifyInitData } from '../../support/telegram.mts';

const botToken = '123456:dev-token-for-tests';
const NOW = 1_800_000_000_000;

describe('signInitData', () => {
  it('signs the way Telegram does, so the server check accepts it', async () => {
    const raw = await signInitData({ auth_date: '1800000000', user: '{"id":1}', query_id: 'q' }, botToken);
    expect(verifyInitData(raw, botToken)).toBe(true);
    expect(verifyInitData(raw, '123456:another-token')).toBe(false);
    expect(verifyInitData(raw.replace('query_id=q', 'query_id=r'), botToken)).toBe(false);
  });

  it('matches a fixed vector', async () => {
    // Computed with Python hmac: HMAC_SHA256(HMAC_SHA256("WebAppData", "token"), "a=1\nb=2").
    const raw = await signInitData({ b: '2', a: '1' }, 'token');
    expect(new URLSearchParams(raw).get('hash')).toBe('6c37dedc7970d093610439263f75f69b9406ef8139b6f63bfd3304eb77293c26');
  });
});

describe('devTelegramHost', () => {
  it('makes a launch hash with fresh, signed initData', async () => {
    const hash = await fakeLaunchHash({ botToken, user: { id: 42, first_name: 'Q' }, startParam: 'ref_1', now: () => NOW });
    const params = readLaunchParams(hash);
    expect(params).toMatchObject({ startParam: 'ref_1', platform: 'android', version: '8.0' });
    expect(params.themeParams?.bg_color).toMatch(/^#/);
    const initData = params.initData ?? '';
    expect(verifyInitData(initData, botToken)).toBe(true);
    expect(parseInitData(initData)).toMatchObject({ authDate: NOW / 1000, startParam: 'ref_1', user: { id: 42, first_name: 'Q', username: 'devtester' } });
  });

  it('is a serve-only Vite plugin that puts the launch script first in <head>', async () => {
    const plugin = devTelegramHost({ botToken, now: () => NOW });
    expect(plugin.apply).toBe('serve');
    const hook = plugin.transformIndexHtml as {
      order: string;
      handler: (html: string, ctx: { path: string; filename: string; originalUrl?: string }) => Promise<Array<{ tag: string; injectTo: string; children: string }>>;
    };
    expect(hook.order).toBe('post');
    const [tag] = await hook.handler('', { path: '/', filename: '/index.html', originalUrl: '/' });
    expect(tag).toMatchObject({ tag: 'script', injectTo: 'head-prepend' });
    expect(tag?.children).toContain('tgWebAppData=');
    expect(tag?.children).not.toContain(botToken);
    expect(tag?.children).toBe(devLaunchScript(await fakeLaunchHash({ botToken, now: () => NOW })));
  });

  it('puts the launch script before the SDK and theme scripts of miniAppShell in a Vite dev server', async () => {
    for (const plugins of [
      [devTelegramHost({ botToken }), miniAppShell()],
      [miniAppShell(), devTelegramHost({ botToken })],
    ]) {
      const server = await createServer({ configFile: false, cacheDir: mkdtempSync(join(tmpdir(), 'lw-client-vite-')), logLevel: 'silent', appType: 'spa', server: { middlewareMode: true, hmr: false, watch: null }, plugins });
      const html = await server.transformIndexHtml('/', '<!doctype html><html><head><title>x</title></head><body></body></html>');
      await server.close();
      const launch = html.indexOf('tgWebAppData=');
      const sdk = html.indexOf(TELEGRAM_SDK_URL);
      const theme = html.indexOf('lw.tg.theme');
      expect(launch).toBeGreaterThan(-1);
      expect(launch).toBeLessThan(sdk);
      expect(sdk).toBeLessThan(theme);
    }
  });

  it('gives a fresh auth_date on each launch', async () => {
    let now = NOW;
    const opts = { botToken, now: () => now };
    const first = parseInitData(await fakeInitData(opts)).authDate;
    now += 60_000;
    expect(parseInitData(await fakeInitData(opts)).authDate).toBe((first ?? 0) + 60);
  });
});
