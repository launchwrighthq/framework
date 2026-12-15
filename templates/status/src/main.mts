// The status app: the status submodule of `ops` in a process of its own, so a crash of another
// app does not stop the alerts about it. It serves GET /health and the inbound routes of the Worker
// and Alertmanager, runs the board and the status bot in its queue worker, and loads the probe and
// source files of src/status/ at boot.
import { fileURLToPath } from 'node:url';
import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { buildHonoApp, entries, httpProvider } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, type Logger, parseProjectConfig, projectSections, type Provider } from '@launchwrighthq/kernel';
import { observeProvider } from '@launchwrighthq/observe';
import { opsProvider } from '@launchwrighthq/ops';
import { loadStatusAdapters, opsStatusAdaptersProvider, opsStatusBotProvider, opsStatusProvider, opsStatusSinkProvider } from '@launchwrighthq/ops/status';
import { QUEUE, queueProvider, type Worker } from '@launchwrighthq/queue';
import { rbacProvider } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { telegramProvider } from '@launchwrighthq/telegram';
import projectConfig from '../__ROOT__/launchwright.config.ts';

/** The app name in section `apps` of the project config. */
export const STATUS_APP = '__APP__';

/** The module providers of the status app, the modules that telegram requires, then the status submodule. */
export const STATUS_PROVIDERS: Provider[] = [
  dbProvider,
  queueProvider,
  secretsProvider,
  httpProvider,
  cacheProvider,
  i18nProvider,
  rbacProvider,
  telegramProvider,
  observeProvider,
  opsProvider,
  opsStatusProvider,
  opsStatusSinkProvider,
  opsStatusBotProvider,
];

export interface StatusAppOptions {
  /** The environment of `drivers.<env>` (default `LW_ENV`, else `local`). */
  env?: string;
  /** The config sections to use instead of the sections of the project config. */
  sections?: Record<string, unknown>;
  /** More providers after the status providers, such as a test binding. */
  extra?: Provider[];
  logger?: Logger;
}

/** Creates the status app with the probe and source files of src/status/. Call `boot()` on the result. */
export async function createStatusApp(opts: StatusAppOptions = {}): Promise<App> {
  const project = parseProjectConfig(projectConfig);
  const env = opts.env ?? process.env['LW_ENV'] ?? 'local';
  const adapters = await loadStatusAdapters(new URL('./status/', import.meta.url));
  return createApp({
    providers: [...STATUS_PROVIDERS, opsStatusAdaptersProvider(adapters), ...(opts.extra ?? [])],
    config: opts.sections ?? projectSections(project, env),
    env,
    app: STATUS_APP,
    project,
    ...(opts.logger ? { logger: opts.logger } : {}),
  });
}

export interface StartStatusAppOptions extends StatusAppOptions {
  /** SIGTERM and SIGINT stop the app (default true). A test that stops the app itself passes false. */
  signals?: boolean;
}

/** The booted status app, its HTTP server and its queue worker. */
export interface StatusServer {
  app: App;
  server: ReturnType<typeof entries.node>;
  worker: Worker;
}

/**
 * Boots the status app, starts its queue worker and serves it on `port`. The worker runs the
 * schedules (the board, the Worker and Watchdog checks, retention, the mail pull) and the job
 * `ops.status.event`. The status provider adds the inbound routes, and a drain stops the worker.
 */
export async function startStatusApp(port: number, opts: StartStatusAppOptions = {}): Promise<StatusServer> {
  const app = await createStatusApp(opts);
  await app.boot();
  const hono = buildHonoApp(app, []);
  const worker = app.get(QUEUE).worker();
  worker.start();
  app.lifecycle.onDrain('queue.worker', () => worker.stop());
  return { app, worker, server: entries.node(hono, port, { app, signals: opts.signals ?? true }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startStatusApp(Number(process.env['PORT'] ?? 3000));
}
