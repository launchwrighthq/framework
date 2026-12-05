// The QA persona launch of devTelegramHost: `?qa=<persona>` signs the launch
// for qaTelegramId(persona), the session route must open the user of /__qa/persona, and a refused
// persona gets a refusal page instead of the app.
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertQaPersona,
  devTelegramHost,
  miniAppShell,
  parseInitData,
  personaInUrl,
  QA_DEV_MARKER,
  qaAccountId,
  qaTelegramId,
  readLaunchParams,
  TELEGRAM_SDK_URL,
} from '../../../src/index.mts';
import { verifyInitData } from '../../support/telegram.mts';
import { startDevServer } from '../../support/dev-server.mts';
import { nodeFetch } from '../../support/node-fetch.mts';

const botToken = '123456:dev-token-for-tests';
const APP_HTML = '<!doctype html><html><head><title>x</title></head><body><script type="module" src="/src/main.mts"></script></body></html>';

/** A stub of the dev API session route. It records each request and answers `answer`. */
const seen: Array<{ method: string; url: string; authorization: string; body: string }> = [];
let answer: { status: number; body: string } = { status: 200, body: '{}' };
// The answer of `GET /__qa/persona/<id>`, and the persona ids that it was asked for.
let personaAnswer: { status: number; body: string } = { status: 200, body: '{}' };
const personaSeen: string[] = [];
let apiOrigin = '';
const api = createServer((req: IncomingMessage, res) => {
  let body = '';
  req.on('data', (chunk: Buffer) => {
    body += chunk.toString('utf8');
  });
  req.on('end', () => {
    if (req.url?.startsWith('/__qa/persona/')) {
      personaSeen.push(req.url.slice('/__qa/persona/'.length));
      res.statusCode = personaAnswer.status;
      res.setHeader('content-type', 'application/json');
      res.setHeader('connection', 'close');
      res.end(personaAnswer.body);
      return;
    }
    seen.push({ method: req.method ?? '', url: req.url ?? '', authorization: req.headers.authorization ?? '', body });
    res.statusCode = answer.status;
    res.setHeader('content-type', 'application/json');
      res.setHeader('connection', 'close');
    res.end(answer.body);
  });
});

const answerUser = (userId: string, created = false): void => {
  answer = { status: 200, body: JSON.stringify({ userId, created }) };
};

beforeAll(async () => {
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  apiOrigin = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
afterAll(async () => {
  api.closeAllConnections();
  await new Promise<void>((resolve, reject) => api.close((err) => (err ? reject(err) : resolve())));
});
const MEMBER_ID = '0190f0f0-0000-7000-8000-00000000a001';

beforeEach(() => {
  seen.length = 0;
  personaSeen.length = 0;
  personaAnswer = { status: 200, body: JSON.stringify({ persona: 'member', userId: MEMBER_ID, telegramId: 900_708_611 }) };
  answerUser(MEMBER_ID);
});

/** The dev HTML of one address, through a Vite dev server with the given plugins. */
async function devHtml(originalUrl: string, plugins = [devTelegramHost({ botToken, qa: { apiOrigin, fetch: nodeFetch } }), miniAppShell()]): Promise<string> {
  const dev = await startDevServer({ plugins });
  try {
    return await dev.vite.transformIndexHtml('/', APP_HTML, originalUrl);
  } finally {
    await dev.close();
  }
}

/** The initData of the launch script in a dev page. */
function launchedInitData(html: string): string {
  const hash = /location\.hash=("(?:[^"\\]|\\.)*")/.exec(html)?.[1];
  if (hash === undefined) throw new Error('The page has no launch script');
  return readLaunchParams(JSON.parse(hash) as string).initData ?? '';
}

describe('qaTelegramId', () => {
  it('folds FNV-1a of the persona id into the QA block', () => {
    // Vectors from an independent Python FNV-1a (32 bit): 900_000_000 + hash % 1_000_000.
    expect(qaTelegramId('member')).toBe(900_708_611);
    expect(qaTelegramId('plan-expiring')).toBe(900_710_093);
    expect(qaTelegramId('guest')).toBe(900_756_659);
    expect(qaTelegramId('trial-ending')).toBe(900_022_929);
    expect(qaTelegramId('catalog.reader')).toBe(900_951_997);
  });

  it('refuses an empty persona id', () => {
    expect(() => qaTelegramId('')).toThrow(expect.objectContaining({ code: 'client.qa.persona' }));
  });

  it('gives the account id qa:<persona>', () => {
    expect(qaAccountId('member')).toBe('qa:member');
  });
});

describe('personaInUrl', () => {
  it('reads ?qa= and answers null when the address names no persona', () => {
    expect(personaInUrl('/catalog?qa=member&page=2')).toBe('member');
    expect(personaInUrl(undefined)).toBeNull();
    expect(personaInUrl('/catalog')).toBeNull();
    expect(personaInUrl('/catalog?qa=')).toBeNull();
  });
});

describe('assertQaPersona', () => {
  it('passes when the session route opens the user that /__qa/persona names, and sends the signed initData', async () => {
    await assertQaPersona({ apiOrigin, fetch: nodeFetch }, 'member', 'auth_date=1&hash=x');
    expect(personaSeen).toEqual(['member']);
    expect(seen).toEqual([{ method: 'POST', url: '/auth/telegram/initdata', authorization: 'tma auth_date=1&hash=x', body: '{"initData":"auth_date=1&hash=x"}' }]);
  });

  it('uses the session route of the option', async () => {
    await assertQaPersona({ apiOrigin, fetch: nodeFetch, sessionPath: '/account/auth/telegram/initdata' }, 'member', 'a=1');
    expect(seen[0]?.url).toBe('/account/auth/telegram/initdata');
  });

  it('refuses a persona that /__qa/persona does not know, without a sign-in', async () => {
    personaAnswer = { status: 404, body: '{"error":{"code":"qa.persona.unseeded"}}' };
    await expect(assertQaPersona({ apiOrigin, fetch: nodeFetch }, 'member', 'a=1')).rejects.toMatchObject({ code: 'client.qa.persona.unseeded' });
    expect(seen).toEqual([]);
  });

  it('refuses a dev API without the qa routes', async () => {
    personaAnswer = { status: 200, body: '{}' };
    await expect(assertQaPersona({ apiOrigin, fetch: nodeFetch }, 'member', 'a=1')).rejects.toMatchObject({ code: 'client.qa.session' });
  });

  it('refuses a launch that created a new account: the persona is not seeded', async () => {
    answerUser('u_123', true);
    await expect(assertQaPersona({ apiOrigin, fetch: nodeFetch }, 'member', 'a=1')).rejects.toMatchObject({ code: 'client.qa.persona.unseeded' });
  });

  it('refuses a launch that opens another account', async () => {
    answerUser('0190f0f0-0000-7000-8000-00000000b002');
    await expect(assertQaPersona({ apiOrigin, fetch: nodeFetch }, 'member', 'a=1')).rejects.toMatchObject({ code: 'client.qa.persona.mismatch' });
  });

  it('refuses a session route that does not answer 2xx or JSON, and a dev API that does not run', async () => {
    answer = { status: 401, body: '{}' };
    await expect(assertQaPersona({ apiOrigin, fetch: nodeFetch }, 'member', 'a=1')).rejects.toMatchObject({ code: 'client.qa.session', message: 'POST /auth/telegram/initdata answered 401' });
    answer = { status: 200, body: 'not json' };
    await expect(assertQaPersona({ apiOrigin, fetch: nodeFetch }, 'member', 'a=1')).rejects.toMatchObject({ code: 'client.qa.session' });
    await expect(assertQaPersona({ apiOrigin: 'http://127.0.0.1:9', fetch: nodeFetch }, 'member', 'a=1')).rejects.toMatchObject({ code: 'client.qa.session' });
  });
});

describe('devTelegramHost with ?qa=<persona>', () => {
  it('signs the launch for qaTelegramId(persona) after the session route confirms the seeded user', async () => {
    const html = await devHtml('/catalog?qa=member');
    const initData = launchedInitData(html);
    expect(verifyInitData(initData, botToken)).toBe(true);
    expect(parseInitData(initData).user).toMatchObject({ id: qaTelegramId('member'), first_name: 'QA', last_name: 'member', username: 'qa_member' });
    // The session route checked the same initData that the page launches with.
    expect(seen).toHaveLength(1);
    expect(seen[0]?.authorization).toBe(`tma ${initData}`);
    expect(html).not.toContain(botToken);
  });

  it('removes ?qa= before the launch script, the SDK and the app bundle run', async () => {
    const html = await devHtml('/catalog?qa=member');
    const boot = html.indexOf('__lwQaPersona');
    expect(boot).toBeGreaterThan(-1);
    expect(html).toContain(QA_DEV_MARKER);
    expect(html.indexOf('history.replaceState')).toBeGreaterThan(boot);
    expect(boot).toBeLessThan(html.indexOf('location.hash='));
    expect(html.indexOf('location.hash=')).toBeLessThan(html.indexOf(TELEGRAM_SDK_URL));
    expect(html.indexOf(TELEGRAM_SDK_URL)).toBeLessThan(html.indexOf('/src/main.mts'));
  });

  it('serves a refusal page, not the app, for a persona that the QA world did not seed', async () => {
    answerUser('u_new', true);
    const html = await devHtml('/catalog?qa=member');
    expect(html).toContain('QA persona refused');
    expect(html).toContain('lw qa world reset');
    expect(html).not.toContain('/src/main.mts');
    expect(html).not.toContain('tgWebAppData');
  });

  it('refuses a persona id of the wrong shape without a call to the API', async () => {
    const html = await devHtml('/catalog?qa=%3C%2Fscript%3E');
    expect(html).toContain('QA persona refused');
    expect(html).toContain('&#60;/script&#62;');
    expect(html).not.toContain('</script>');
    expect(seen).toHaveLength(0);
  });

  it('refuses ?qa= when the persona launch is off', async () => {
    const html = await devHtml('/catalog?qa=member', [devTelegramHost({ botToken }), miniAppShell()]);
    expect(html).toContain('The persona launch is off');
    expect(html).not.toContain('/src/main.mts');
    expect(seen).toHaveLength(0);
  });

  it('keeps the plain dev launch for an address without ?qa=, with no QA marker and no API call', async () => {
    const html = await devHtml('/catalog');
    expect(parseInitData(launchedInitData(html)).user).toMatchObject({ id: 99_000_001 });
    expect(html).not.toContain(QA_DEV_MARKER);
    expect(html).toContain('/src/main.mts');
    expect(seen).toHaveLength(0);
  });
});
