// The status app: the status submodule of `ops` in a process of its own, so a crash of another
// app does not stop the alerts about it. It serves GET /health and the inbound routes of the Worker
// and Alertmanager, runs the board and the status bot, and loads the probe and source files of
// src/status/ at boot.
import { fileURLToPath } from 'node:url';
import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { buildHonoApp, entries, httpProvider } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, type Logger, parseProjectConfig, projectSections, type Provider } from '@launchwrighthq/kernel';
import { observeProvider } from '@launchwrighthq/observe';
import { opsProvider } from '@launchwrighthq/ops';
import {
  loadStatusAdapters,
  opsStatusAdaptersProvider,
  opsStatusBotProvider,
  opsStatusProvider,
  opsStatusSinkProvider,
  statusRoutes,
} from '@launchwrighthq/ops/status';
import { queueProvider } from '@launchwrighthq/queue';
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await createStatusApp();
  await app.boot();
  entries.node(buildHonoApp(app, [statusRoutes]), Number(process.env['PORT'] ?? 3000), { app });
}
