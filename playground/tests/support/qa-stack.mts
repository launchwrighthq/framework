// The servers of a playground QA pass, all on loopback: the QA world on its own PGlite database,
// the QA API (`lw qa world api`), the fake Bot API with its chat page, the web dev server with
// `/__states` and the Mini App dev surface with the persona launch. The QA pass test and
// `pnpm lw-qa` run their plans on it. Vite must load this file: the QA app compiles Solid pages.
import { createServer as createNetServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createPlaywrightTarget, qaCommand, type QaCommandOptions } from '@launchwrighthq/qa-adapter';
import { listWorld, loadRegistry, qaFakeBots, qaTelegramId, registryHash } from '@launchwrighthq/qa-adapter/world';
import { webhookSecret } from '@launchwrighthq/telegram';
import { type FakeTelegram, serveFakeTelegram } from '@launchwrighthq/telegram/testing';
import { createServer, mergeConfig, type ViteDevServer } from 'vite';
import { playgroundSections } from '../../apps/api/src/main.mts';
import webConfig from '../../apps/client/vite.config.ts';
import projectConfig from '../../launchwright.config.ts';
import { miniDevConfig } from './mini-dev.mts';
import { headlessShell, PLAYGROUND } from './playground.mts';

const BOT_ID = Number(projectConfig.modules.telegram.bots.brand.token.split(':')[0]);

/** The exit code and the output lines of one `lw qa` call. */
export interface QaRun {
  code: number;
  out: string[];
  err: string[];
}

/** The QA config and the fake Bot API of a pass, and the `lw qa` command bound to them. */
export interface QaStack {
  /** The config of every `lw qa` call. `serveQaStack` adds the origins of its servers. */
  sections: Record<string, unknown>;
  readonly fake: FakeTelegram;
  /** The options of one `lw qa` call, with its output lines. */
  cli(extra?: Partial<QaCommandOptions>): { out: string[]; err: string[]; opts: QaCommandOptions };
  /** Runs `lw qa <args>` and keeps its exit code and output lines. */
  run(args: string[], extra?: Partial<QaCommandOptions>): Promise<QaRun>;
}

/** The running servers of a stack. */
export interface QaServers {
  webUrl: string;
  miniUrl: string;
  close(): Promise<void>;
}

/** Chromium from the Playwright cache, for the `targets` option of a session or a states run. */
export const qaPlaywright = () => createPlaywrightTarget({ executablePath: headlessShell() });

/** A free loopback port. Config `qa.apiPort` takes a fixed port, so a stack picks one first. */
async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  return port;
}

export interface QaStackOptions {
  database: string;
  /** Relative to the playground. */
  reportDir: string;
  /** The `qaApp` entry. Default: the entry whose pages carry no client script and need no build. */
  app?: string;
}

/** Starts the fake Bot API and builds the QA config. */
export async function openQaStack(opts: QaStackOptions): Promise<QaStack> {
  const base = playgroundSections();
  const registry = await loadRegistry(PLAYGROUND);
  const bots = qaFakeBots(base, registryHash(listWorld(registry)));
  const personas = registry.personas.map((p) => ({ id: p.id, telegramId: qaTelegramId(p.id), firstName: `QA ${p.id}` }));
  const apiPort = await freePort();
  const fake = await serveFakeTelegram({ env: 'local', bots, personas });
  const qa = {
    ...(base['qa'] as Record<string, unknown>),
    app: opts.app ?? 'apps/api/tests/support/qa-app.mts',
    database: opts.database,
    apiPort,
    telegramUrl: fake.url,
    reportDir: opts.reportDir,
  };
  const stack: QaStack = {
    sections: { ...base, qa },
    fake,
    cli(extra = {}) {
      const out: string[] = [];
      const err: string[] = [];
      return { out, err, opts: { cwd: PLAYGROUND, env: 'local', config: stack.sections, out: (l) => void out.push(l), err: (l) => void err.push(l), ...extra } };
    },
    async run(args, extra = {}) {
      const c = stack.cli(extra);
      const code = await qaCommand.run(args, c.opts);
      return { code, out: c.out, err: c.err };
    },
  };
  return stack;
}

/** Runs `lw qa world api` until `signal` aborts. Resolves once it listens, with the end of the run. */
async function startApi(stack: QaStack, worldRoot: string, signal: AbortSignal): Promise<{ ended: Promise<number> }> {
  const c = stack.cli({ cwd: worldRoot, signal });
  let listening!: () => void;
  const ready = new Promise<void>((resolve) => (listening = resolve));
  c.opts.out = (line) => {
    c.out.push(line);
    if (line.startsWith('qa api on ')) listening();
  };
  const ended = qaCommand.run(['world', 'api'], c.opts);
  await Promise.race([ready, ended.then((code) => Promise.reject(new Error(`lw qa world api exited ${code}: ${c.err.join('\n')}`)))]);
  return { ended };
}

/** Points the webhook of the brand bot at the QA API, which holds the fake token. Gives the token. */
async function setWebhook(stack: QaStack, apiUrl: string): Promise<string> {
  const token = qaFakeBots(stack.sections, registryHash(listWorld(await loadRegistry(PLAYGROUND))))[0]?.token;
  if (token === undefined) throw new Error('config telegram.bots has no bot, so the QA world has no fake token');
  const hook = await fetch(`${stack.fake.url}/bot${token}/setWebhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${apiUrl}/tg/bots/${BOT_ID}`, secret_token: webhookSecret(projectConfig.modules.telegram.webhook.secret, BOT_ID) }),
  });
  if (hook.status !== 200) throw new Error(`setWebhook on the fake Bot API answered ${hook.status}: ${await hook.text()}`);
  return token;
}

const urlOf = (server: ViteDevServer): string => `http://127.0.0.1:${(server.httpServer?.address() as AddressInfo).port}`;

/**
 * Starts the QA API and both dev servers, and writes their origins to `qa.baseUrls` of the stack.
 * `worldRoot` is the project root that `lw qa world reset` seeded.
 */
export async function serveQaStack(stack: QaStack, worldRoot: string = PLAYGROUND): Promise<QaServers> {
  const stops: Array<() => Promise<unknown>> = [];
  const close = async (): Promise<void> => {
    for (const stop of stops.splice(0)) await stop();
  };
  try {
    const qa = stack.sections['qa'] as Record<string, unknown>;
    const apiUrl = `http://127.0.0.1:${qa['apiPort'] as number}`;
    const abort = new AbortController();
    const api = await startApi(stack, worldRoot, abort.signal);
    stops.push(() => {
      abort.abort();
      return api.ended;
    });
    const token = await setWebhook(stack, apiUrl);

    const dev = { configFile: false as const, logLevel: 'silent' as const, server: { host: '127.0.0.1', port: 0 } };
    const web = await createServer(mergeConfig(webConfig, { ...dev, root: join(PLAYGROUND, 'apps/client') }));
    stops.push(() => web.close());
    await web.listen();
    const mini = await createServer(mergeConfig(miniDevConfig({ qaApi: apiUrl, botToken: token, telegramSdk: false }), dev));
    stops.push(() => mini.close());
    await mini.listen();

    stack.sections = { ...stack.sections, qa: { ...qa, baseUrls: { web: apiUrl, miniapp: urlOf(mini), bot: stack.fake.url } } };
    return { webUrl: urlOf(web), miniUrl: urlOf(mini), close };
  } catch (cause) {
    await close();
    throw cause;
  }
}
