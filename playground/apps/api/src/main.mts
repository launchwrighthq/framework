// The playground server: every TS module provider, the project config of `launchwright.config.ts`
// for one environment, and one Hono app over the project routes and the module routes.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { abtestsProvider, abtestsRoutes } from '@launchwrighthq/abtests';
import { abtestsConsole } from '@launchwrighthq/abtests/console';
import { abuseProvider } from '@launchwrighthq/abuse';
import { aiMediaProvider } from '@launchwrighthq/ai-media';
import { analyticsProvider } from '@launchwrighthq/analytics';
import { apiProvider, apiRoutes, buildCatalogue } from '@launchwrighthq/api';
import { approvalsProvider } from '@launchwrighthq/approvals';
import { audienceConsole, audienceProvider } from '@launchwrighthq/audience';
import { auditProvider } from '@launchwrighthq/audit';
import { authProvider, authRoutes } from '@launchwrighthq/auth';
import { authConsole } from '@launchwrighthq/auth/console';
import { brandProvider } from '@launchwrighthq/brand';
import { broadcastsProvider, broadcastsRoutes } from '@launchwrighthq/broadcasts';
import { broadcastsConsole } from '@launchwrighthq/broadcasts/console';
import { buildProvider } from '@launchwrighthq/build';
import { cacheProvider } from '@launchwrighthq/cache';
import { ciProvider } from '@launchwrighthq/ci';
import { clientProvider } from '@launchwrighthq/client/server';
import { configProvider } from '@launchwrighthq/config';
import { consoleProvider, consoleRoutes, queueConsole } from '@launchwrighthq/console';
import { analyticsConsole } from '@launchwrighthq/console/analytics';
import { auditConsole } from '@launchwrighthq/console/audit';
import { approvalsConsole } from '@launchwrighthq/approvals/console';
import { tenancyConsole } from '@launchwrighthq/tenancy/console';
import { DB, type Db, dbProvider, migrate, openDb } from '@launchwrighthq/db';
import { deployProvider } from '@launchwrighthq/deploy';
import { devProvider } from '@launchwrighthq/dev';
import { edgeProvider } from '@launchwrighthq/edge';
import { envProvider } from '@launchwrighthq/env';
import { gpuProvider } from '@launchwrighthq/gpu';
import { gpuConsole } from '@launchwrighthq/gpu/console';
import { harnessProvider } from '@launchwrighthq/harness';
import { buildHonoApp, entries, httpProvider, type ModuleRouteTable, PAGE_RENDERER, type PageRenderer, type RouteTable } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, type Logger, parseProjectConfig, projectSections, provider, type Provider } from '@launchwrighthq/kernel';
import { llmProvider } from '@launchwrighthq/llm/store';
import { llmConsole } from '@launchwrighthq/llm/console';
import { mailConsole } from '@launchwrighthq/mail/console';
import { loraProvider } from '@launchwrighthq/lora';
import { mailProvider } from '@launchwrighthq/mail';
import { modalsProvider, modalsRoutes } from '@launchwrighthq/modals';
import { modalsConsole } from '@launchwrighthq/modals/console';
import { monitoringProvider } from '@launchwrighthq/monitoring';
import { notifyProvider, notifyRoutes } from '@launchwrighthq/notify';
import { notifyConsole } from '@launchwrighthq/notify/console';
import { paymentsConsole } from '@launchwrighthq/payments/console';
import { observeProvider } from '@launchwrighthq/observe';
import { opsProvider } from '@launchwrighthq/ops';
import { landingRoutes, partnersProvider, partnersRoutes } from '@launchwrighthq/partners';
import { PARTNER_API, partnerApiProvider, partnerApiRoutes } from '@launchwrighthq/partners/api';
import { partnersConsole } from '@launchwrighthq/partners/console';
import { partnerConsoleRoutes } from '@launchwrighthq/partners/partner';
import { partnerBotLaunchRoutes } from '@launchwrighthq/partners/telegram';
import { paymentsProvider, paymentsRoutes } from '@launchwrighthq/payments';
import { perfProvider } from '@launchwrighthq/perf';
import { proxyProvider } from '@launchwrighthq/proxy';
import { qaProvider } from '@launchwrighthq/qa-adapter';
import { qaDeviceProvider } from '@launchwrighthq/qa-adapter/device';
import { qaIntakeProvider } from '@launchwrighthq/qa-adapter/intake';
import { qaRoutes } from '@launchwrighthq/qa-adapter/routes';
import type { QaAppEntry } from '@launchwrighthq/qa-adapter/world';
import { queueProvider } from '@launchwrighthq/queue';
import { ratelimitProvider } from '@launchwrighthq/ratelimit';
import { ratelimitConsole } from '@launchwrighthq/ratelimit/console';
import { rbacProvider } from '@launchwrighthq/rbac';
import { referralsProvider, referralsRoutes } from '@launchwrighthq/referrals';
import { referralsConsole } from '@launchwrighthq/referrals/console';
import { telegramConsole } from '@launchwrighthq/telegram/console';
import { webhooksConsole } from '@launchwrighthq/webhooks/console';
import { rendererProvider, rendererRoutes } from '@launchwrighthq/renderer';
import { secretsProvider } from '@launchwrighthq/secrets';
import { seoProvider, seoRoutes } from '@launchwrighthq/seo';
import { statsProvider } from '@launchwrighthq/stats';
import { storageProvider } from '@launchwrighthq/storage';
import { defaultThemeProvider } from '@launchwrighthq/theme-default';
import { telegramProvider, telegramRoutes } from '@launchwrighthq/telegram';
import { tenancyProvider } from '@launchwrighthq/tenancy';
import { tunnelProvider } from '@launchwrighthq/tunnel';
import { uiProvider } from '@launchwrighthq/ui';
import { userbotsProvider } from '@launchwrighthq/userbots';
import { userbotsConsole } from '@launchwrighthq/userbots/console';
import { webhooksProvider } from '@launchwrighthq/webhooks';
import projectConfig from '../../../launchwright.config.ts';
import appProvider from './providers/app.provider.mts';
import { notesConsole } from './http/notes-console.mts';
import { notesProvider } from './modules/notes/index.mts';
import { notificationsProvider } from './modules/notifications/index.mts';
import { podcastPartnerProvider } from './domain/partners/registries.mts';
import projectRoutes from './routes.mts';

/** The project root: the folder of `launchwright.config.ts`. */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Every TS module provider of the playground, and the theme provider. */
export const MODULE_PROVIDERS: Provider[] = [
  abtestsProvider,
  abuseProvider,
  aiMediaProvider,
  analyticsProvider,
  apiProvider,
  approvalsProvider,
  audienceProvider,
  auditProvider,
  authProvider,
  brandProvider,
  broadcastsProvider,
  buildProvider,
  cacheProvider,
  ciProvider,
  clientProvider,
  configProvider,
  consoleProvider,
  dbProvider,
  deployProvider,
  devProvider,
  edgeProvider,
  envProvider,
  gpuProvider,
  harnessProvider,
  httpProvider,
  i18nProvider,
  llmProvider,
  loraProvider,
  mailProvider,
  modalsProvider,
  monitoringProvider,
  notifyProvider,
  observeProvider,
  opsProvider,
  partnersProvider,
  partnerApiProvider,
  paymentsProvider,
  perfProvider,
  proxyProvider,
  qaProvider,
  qaDeviceProvider,
  qaIntakeProvider,
  queueProvider,
  ratelimitProvider,
  rbacProvider,
  referralsProvider,
  rendererProvider,
  secretsProvider,
  seoProvider,
  statsProvider,
  storageProvider,
  telegramProvider,
  tenancyProvider,
  tunnelProvider,
  uiProvider,
  userbotsProvider,
  webhooksProvider,
  defaultThemeProvider,
];

/** The providers of the project: the app bindings, then the provider of each domain module. */
export const APP_PROVIDERS: Provider[] = [appProvider, notesProvider, notificationsProvider, podcastPartnerProvider];

export interface PlaygroundOptions {
  /** The environment of `drivers.<env>` (default `local`). */
  env?: string;
  /** The project config to use instead of `launchwright.config.ts` (a test swaps drivers here). */
  config?: unknown;
  /** The config sections to use as they are, instead of the sections of `config` (the QA world gives them). */
  sections?: Record<string, unknown>;
  /** Providers to leave out, by name. */
  without?: string[];
  /** More providers after the module providers and the app provider. */
  extra?: Provider[];
  /** A page renderer that replaces the one the client boot binds from `lw build client` (a test renders with no build). */
  renderer?: (app: App) => PageRenderer;
  logger?: Logger;
}

/** The config sections of the project for `env`. */
export function playgroundSections(opts: PlaygroundOptions = {}): Record<string, unknown> {
  return projectSections(parseProjectConfig(opts.config ?? projectConfig), opts.env ?? 'local');
}

/** The migration folder of the project. */
export const MIGRATIONS = resolve(ROOT, 'packages/db/migrations');

/**
 * Opens the database of the config, applies the project migrations, and creates the playground
 * app over that database. Call `boot()` on the result. `shutdown()` closes the database.
 */
export async function createPlaygroundApp(opts: PlaygroundOptions = {}): Promise<App> {
  const sections = opts.sections ?? playgroundSections(opts);
  const db: Db = openDb(sections.db as Parameters<typeof openDb>[0]);
  await migrate(db, MIGRATIONS);
  const migrated = provider({
    name: 'playground-db',
    requires: ['db', 'http'],
    register(app) {
      app.instance(DB, db);
      if (opts.renderer) app.instance(PAGE_RENDERER, opts.renderer(app));
    },
  });
  const without = new Set(opts.without ?? []);
  const providers = [...MODULE_PROVIDERS, migrated, ...APP_PROVIDERS, ...(opts.extra ?? [])].filter((p) => !without.has(p.name));
  return createApp({ providers, config: sections, env: opts.env ?? 'local', ...(opts.logger ? { logger: opts.logger } : {}) });
}

/** Creates and boots the playground app. */
export async function bootPlayground(opts: PlaygroundOptions = {}): Promise<App> {
  const app = await createPlaygroundApp(opts);
  await app.boot();
  return app;
}

/**
 * The route tables of a booted playground app: the project routes, then the module routes of
 * auth, payments, telegram, seo, renderer, qa, notify, abtests, modals, broadcasts, referrals,
 * partners (with the landing pages, the partner console, the bot launch and the OAuth routes of the partner API), api (catalogue,
 * docs, MCP) and console. The partner API under `/v1/partner` stays out of the operator catalogue.
 */
export function playgroundTables(app: App): Array<RouteTable | ModuleRouteTable> {
  const installed = new Set(app.bindings().map((b) => b.boundBy));
  const own: Array<RouteTable | ModuleRouteTable> = [
    projectRoutes,
    authRoutes(app),
    paymentsRoutes,
    telegramRoutes,
    seoRoutes,
    rendererRoutes(),
    qaRoutes(app),
    ...(installed.has('notify') ? [notifyRoutes(app)] : []),
    ...(installed.has('abtests') ? [abtestsRoutes] : []),
    ...(installed.has('modals') ? [modalsRoutes(app)] : []),
    ...(installed.has('broadcasts') ? [broadcastsRoutes(app)] : []),
    ...(installed.has('referrals') ? [referralsRoutes] : []),
    ...(installed.has('partners') ? [partnersRoutes, landingRoutes, ...partnerConsoleRoutes(app)] : []),
    ...(installed.has('partners') && installed.has('telegram') ? [partnerBotLaunchRoutes()] : []),
  ];
  const partnerApi = installed.has('partners-api') ? partnerApiRoutes(app) : [];
  const partnerTable = installed.has('partners-api') ? app.get(PARTNER_API).table : null;
  own.push(...partnerApi.filter((t) => t !== partnerTable));
  const extensions = [
    ...(installed.has('audit') ? [auditConsole] : []),
    ...(installed.has('auth') ? [authConsole] : []),
    ...(installed.has('approvals') ? [approvalsConsole] : []),
    ...(installed.has('tenancy') ? [tenancyConsole] : []),
    ...(installed.has('analytics') ? [analyticsConsole] : []),
    ...(installed.has('ratelimit') ? [ratelimitConsole] : []),
    ...(installed.has('llm') ? [llmConsole] : []),
    ...(installed.has('notify') ? [notifyConsole] : []),
    ...(installed.has('abtests') ? [abtestsConsole] : []),
    ...(installed.has('modals') ? [modalsConsole] : []),
    ...(installed.has('broadcasts') ? [broadcastsConsole] : []),
    ...(installed.has('referrals') ? [referralsConsole] : []),
    ...(installed.has('partners') ? [partnersConsole] : []),
    ...(installed.has('gpu') ? [gpuConsole] : []),
    ...(installed.has('queue') ? [queueConsole] : []),
    ...(installed.has('audience') ? [audienceConsole] : []),
    ...(installed.has('mail') ? [mailConsole] : []),
    ...(installed.has('payments') ? [paymentsConsole] : []),
    ...(installed.has('telegram') ? [telegramConsole] : []),
    ...(installed.has('userbots') ? [userbotsConsole] : []),
    ...(installed.has('webhooks') ? [webhooksConsole] : []),
    notesConsole,
  ];
  const console = consoleRoutes(app, { extensions });
  const catalogue = buildCatalogue([...own, console]);
  return [...own, ...(partnerTable !== null ? [partnerTable] : []), console, apiRoutes(app, catalogue)];
}

/** The Hono app of a booted playground app. */
export function playgroundServer(app: App): ReturnType<typeof buildHonoApp> {
  return buildHonoApp(app, playgroundTables(app));
}

/**
 * The QA app of the `qa` module: the playground on the config sections of the QA
 * world. `lw qa world` overlays the sections with the QA database, the fake Bot API and
 * `qa.routes` on, so the `/__qa` routes mount on the QA API only, never on the playground server.
 */
export function playgroundQaApp(opts: Pick<PlaygroundOptions, 'renderer' | 'logger' | 'extra'> = {}): QaAppEntry {
  return {
    create: (sections, env) => createPlaygroundApp({ ...opts, sections, env }),
    // The qa library ships a copy of the kernel App type, which lags a newer kernel by members such as `decorate`.
    serve: (app) => playgroundServer(app as App),
  };
}

/** The `qaApp` export that config `qa.app` names. */
export const qaApp: QaAppEntry = playgroundQaApp();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await bootPlayground({ env: process.env['LW_ENV'] ?? 'local' });
  entries.node(playgroundServer(app), Number(process.env['PORT'] ?? 3000), { app });
}
