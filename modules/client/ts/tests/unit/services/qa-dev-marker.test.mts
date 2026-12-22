// The bundle marker: the dev-only QA code carries `lw-qa-dev-only`.
// A production build of a Mini App with devTelegramHost (persona launch on), miniAppShell and
// qaStatesPage holds no marker, because both QA plugins are `apply: 'serve'`. The dev server of
// the same config serves the marker on a persona launch and on `/__states`.
import { mkdtemp } from 'node:fs/promises';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type PluginOption, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { devTelegramHost, miniAppShell, QA_DEV_MARKER, TELEGRAM_SDK_URL } from '../../../src/index.mts';
import { qaStatesPage } from '../../../src/services/qa-states.mts';
import { send, startDevServer } from '../../support/dev-server.mts';
import { solidBrowser } from '../../vitest.plugins.mts';
import { nodeFetch } from '../../support/node-fetch.mts';

const app = join(dirname(fileURLToPath(import.meta.url)), '../../support/qa-app');
const botToken = '123456:dev-token-for-tests';

let cacheDir = '';
let apiOrigin = '';
const api: Server = createHttpServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ userId: 'qa:member', created: false }));
  });
});

beforeAll(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'lw-vite-'));
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  apiOrigin = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
afterAll(async () => {
  api.closeAllConnections();
  await new Promise<void>((resolve, reject) => api.close((err) => (err ? reject(err) : resolve())));
});

const plugins = (): PluginOption[] => [
  devTelegramHost({ botToken, qa: { apiOrigin, fetch: nodeFetch } }),
  miniAppShell(),
  qaStatesPage({ framework: 'react', components: { Badge: './Badge.mts' }, wrapper: './Providers.mts' }),
  solidBrowser(),
];

/** Every emitted file of a production build, by file name. */
async function productionBuild(input: string): Promise<Map<string, string>> {
  const result = (await build({
    root: app,
    cacheDir,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    plugins: plugins(),
    build: { write: false, rolldownOptions: { input: join(app, input) } },
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const files = new Map<string, string>();
  for (const output of Array.isArray(result) ? result : [result]) {
    for (const file of output.output) {
      files.set(file.fileName, file.type === 'chunk' ? file.code : typeof file.source === 'string' ? file.source : Buffer.from(file.source).toString('latin1'));
    }
  }
  return files;
}

const holding = (files: Map<string, string>): string[] => [...files].filter(([, text]) => text.includes(QA_DEV_MARKER)).map(([name]) => name);

describe('the lw-qa-dev-only marker', () => {
  it('is in no file of a production build with the QA plugins configured', async () => {
    const files = await productionBuild('index.html');
    const html = files.get('index.html') ?? '';
    // The build ran the plugins that apply to a build: miniAppShell added the SDK script.
    expect(html).toContain(TELEGRAM_SDK_URL);
    expect([...files.keys()].some((name) => name.endsWith('.js'))).toBe(true);
    expect(holding(files)).toEqual([]);
    expect(html).not.toContain('tgWebAppData');
  });

  it('is in a production build that ships QA code, so the scan sees it', async () => {
    const files = await productionBuild('leak.mts');
    expect(holding(files).length).toBeGreaterThan(0);
  });

  it('is in the dev HTML of a persona launch and of /__states', async () => {
    const dev = await startDevServer({ root: app, plugins: plugins() });
    try {
      const index = '<!doctype html><html><head><title>qa app</title></head><body><script type="module" src="/main.mts"></script></body></html>';
      expect(await dev.vite.transformIndexHtml('/', index, '/')).not.toContain(QA_DEV_MARKER);
      expect(await dev.vite.transformIndexHtml('/', index, '/?qa=member')).toContain(QA_DEV_MARKER);
      expect((await send(`${dev.origin}/__states?c=Badge`)).body).toContain(QA_DEV_MARKER);
      expect((await send(`${dev.origin}/@id/__x00__virtual:lw-qa-states`)).body).toContain(QA_DEV_MARKER);
    } finally {
      await dev.close();
    }
  });
});
