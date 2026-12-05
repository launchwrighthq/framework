// The guards of the fake Telegram server: loopback only, never in production.
import { request } from 'node:http';
import { beforeAll, describe, expect, it } from 'vitest';
import { serveFakeTelegram } from '../../../src/testing/index.mts';
import { later, warmFetch } from '../../support/later.mts';

beforeAll(warmFetch);

const BOT = { username: 'echo_bot', token: '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
const PERSONA = { id: 'owner', telegramId: 5001, firstName: 'Grace' };

describe('serveFakeTelegram', () => {
  it('refuses to start in the production environment', async () => {
    await expect(serveFakeTelegram({ env: 'production', bots: [BOT], personas: [PERSONA] })).rejects.toMatchObject({ code: 'telegram.fake.production' });
  });

  it('refuses a host that is not loopback', async () => {
    await expect(serveFakeTelegram({ env: 'development', host: '0.0.0.0', bots: [BOT], personas: [PERSONA] })).rejects.toMatchObject({ code: 'telegram.fake.host' });
  });

  it('binds 127.0.0.1 by default and answers 401 to an unknown token', async () => {
    const fake = await serveFakeTelegram({ env: 'development', bots: [BOT], personas: [PERSONA] });
    later(() => fake.close());
    expect(fake.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const wrong = await fetch(`${fake.url}/bot123456:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB/getMe`, { method: 'POST' });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ ok: false, error_code: 401 });
    const right = (await (await fetch(`${fake.url}/bot${BOT.token}/getMe`, { method: 'POST' })).json()) as { result: { id: number; username: string } };
    expect(right.result).toMatchObject({ id: 123456, username: 'echo_bot' });
  });

  it('refuses two personas with one id', async () => {
    await expect(serveFakeTelegram({ env: 'development', bots: [BOT], personas: [PERSONA, PERSONA] })).rejects.toMatchObject({ code: 'telegram.fake.config' });
  });

  it('refuses another Host, and a page action from another origin or without a JSON body', async () => {
    const fake = await serveFakeTelegram({ env: 'development', bots: [BOT], personas: [PERSONA] });
    later(() => fake.close());
    const { port } = new URL(fake.url);
    const status = (path: string, headers: Record<string, string>, method = 'GET'): Promise<number> =>
      new Promise((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: Number(port), path, method, headers }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end(method === 'POST' ? '{}' : undefined);
      });
    expect(await status('/__tg', { host: `rebound.example:${port}` })).toBe(421);
    expect(await status('/__tg', { host: `127.0.0.1:${port}` })).toBe(200);
    expect(await status('/__tg/api/send', { host: `127.0.0.1:${port}`, 'content-type': 'text/plain' }, 'POST')).toBe(403);
    expect(await status('/__tg/api/send', { host: `127.0.0.1:${port}`, 'content-type': 'application/json', origin: 'http://evil.example' }, 'POST')).toBe(403);
    expect(await status('/__tg/api/send', { host: `127.0.0.1:${port}`, 'content-type': 'application/json', origin: fake.url }, 'POST')).toBe(404);
  });
});
