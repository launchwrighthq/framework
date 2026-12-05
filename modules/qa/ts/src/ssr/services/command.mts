// `lw qa ssr [app] [--url <origin>] [--widths 390,1440] [--mini] [--persona <id>] [--out <dir>]`:
// the parity check of the server-rendered pages of a web app.
import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Browser } from '@playwright/test';
import { isCodedError, type QaCommandOptions, type QaSubcommand } from '@launchwrighthq/qa-engine';
import { messageOf, type ResolvedApp, sectionApps, SERVER_ENTRY_FILE, servedWebApps, ssrOutDirs, systemClock } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { miniLaunch } from './mini-launch.mts';
import { parityReport, writeReport } from './report.mts';
import { DEFAULT_WIDTHS, runParity } from './run.mts';
import { bundlePages, openQaServer, type QaServer } from './serve.mts';
import { parityTargets, routesOfApp } from './targets.mts';
import { QA_SESSION_PATH, webSession } from './web-session.mts';

const USAGE = [
  'usage: lw qa ssr [app] [--url <origin>] [--widths 390,1440] [--mini] [--persona <id>] [--out <dir>]',
  '  Serves the built app (lw build <app>) on the QA world and compares each page with scripts off and hydrated.',
  '  --url      visit a running server instead; the QA app still boots for its route table',
  '  --mini     check the Mini App under its mount, launched through the fake Telegram host',
  '  --persona  the QA persona: the Telegram user of a Mini App run, the signed-in reader of a web run',
  '             a web run signs in with --persona, or with the first persona when config sets qa.sessionRoute',
  '  --out      the report folder; default .lw/qa/ssr/<run id>/',
];

/** The parsed arguments of `lw qa ssr`. */
export interface SsrArgs {
  app?: string;
  url?: string;
  widths: number[];
  mini: boolean;
  persona?: string;
  out?: string;
}

/** The flags of `args`. An unknown flag, or a flag without its value, throws UsageError. */
function flagsOf(args: readonly string[]): ReturnType<typeof parseFlags> {
  try {
    return parseFlags(args);
  } catch (cause) {
    throw new UsageError(messageOf(cause), { cause });
  }
}

function parseFlags(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: { url: { type: 'string' }, widths: { type: 'string' }, mini: { type: 'boolean' }, persona: { type: 'string' }, out: { type: 'string' } },
  });
}

/** Parses the arguments. Throws a UsageError with the reason on a bad argument. */
export function parseSsrArgs(args: readonly string[]): SsrArgs {
  const { values, positionals } = flagsOf(args);
  if (positionals.length > 1) throw new UsageError(`one app at most, got ${positionals.join(' ')}`);
  const widths = values.widths === undefined ? [...DEFAULT_WIDTHS] : values.widths.split(',').map((w) => Number(w.trim()));
  if (widths.length === 0 || widths.some((w) => !Number.isInteger(w) || w <= 0)) throw new UsageError(`--widths takes positive whole numbers, got ${values.widths}`);
  if (values.url !== undefined && !/^https?:\/\/[^/]+$/.test(values.url)) throw new UsageError(`--url takes an origin such as http://127.0.0.1:3000, got ${values.url}`);
  return {
    widths,
    mini: values.mini === true,
    ...(positionals[0] === undefined ? {} : { app: positionals[0] }),
    ...(values.url === undefined ? {} : { url: values.url }),
    ...(values.persona === undefined ? {} : { persona: values.persona }),
    ...(values.out === undefined ? {} : { out: values.out }),
  };
}

/** The web app of the run: the named one, else the first web app that a node app serves. */
function pickApp(apps: readonly ResolvedApp[], name: string | undefined): ResolvedApp | string {
  const web = apps.filter((a) => a.runtime === 'web');
  if (name !== undefined) return web.find((a) => a.name === name) ?? `no web app named ${name}; web apps: ${web.map((a) => a.name).join(', ') || 'none'}`;
  return servedWebApps(apps, undefined)[0] ?? 'the project has no web app that a node app serves';
}

/** The run folder: `--out`, else `.lw/qa/ssr/<run id>/` of the project. */
function runFolder(root: string, out: string | undefined): string {
  if (out !== undefined) return isAbsolute(out) ? out : resolve(root, out);
  return join(root, '.lw', 'qa', 'ssr', systemClock.date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'));
}

/** The persona that a web run signs in: `--persona`, else the first persona when config `qa.sessionRoute` is set. */
function webPersona(a: SsrArgs, sections: Record<string, unknown>, server: QaServer): string | undefined {
  if (a.mini) return undefined;
  if (a.persona !== undefined) return a.persona;
  const qa = (sections.qa ?? {}) as { sessionRoute?: unknown };
  return qa.sessionRoute === undefined ? undefined : server.persona;
}

/** What a caller may give instead of the defaults of the command. */
export interface SsrDeps {
  /** A launched browser, which the check leaves open. Default: Chromium of `@playwright/test`. */
  browser?: Browser;
}

async function check(a: SsrArgs, app: ResolvedApp, opts: QaCommandOptions, deps: SsrDeps): Promise<number> {
  const root = opts.cwd;
  const dirs = ssrOutDirs(app.name);
  const serverFile = join(root, a.mini ? dirs.miniServer : dirs.server, SERVER_ENTRY_FILE);
  if (a.url === undefined && !existsSync(serverFile)) {
    opts.err(`lw qa ssr: ${serverFile} is missing. Run lw build ${app.name} first.`);
    return 2;
  }
  const pages = existsSync(serverFile) ? await bundlePages(serverFile) : {};
  const server: QaServer = await openQaServer({ root, sections: opts.config ?? {}, env: opts.env ?? 'local', listen: a.url === undefined });
  try {
    const isDefault = servedWebApps(sectionApps(opts.config ?? {}), app.servedBy)[0]?.name === app.name;
    const ssr = a.mini ? app.miniApp?.ssr : app.ssr;
    const base = a.mini ? app.miniApp?.mount : '/';
    const locale = a.mini || server.localeSegment === undefined ? {} : { localeSegment: server.localeSegment };
    const targets = parityTargets(routesOfApp(server.routes, app.name, { isDefault }), pages, { appSsr: ssr?.enabled ?? true, ...(base === undefined ? {} : { base }), ...locale });
    const out = runFolder(root, a.out);
    const origin = (a.url ?? server.origin) as string;
    const mini = a.mini ? await miniLaunch({ server, ...(a.persona === undefined ? {} : { persona: a.persona }) }) : undefined;
    const persona = webPersona(a, opts.config ?? {}, server);
    const cookies = persona === undefined ? undefined : await webSession(origin, persona);
    if (persona !== undefined && cookies === undefined) opts.out(`${QA_SESSION_PATH} is not mounted: the pages run signed out`);
    const results = await runParity({
      origin,
      targets,
      widths: a.widths,
      out,
      ...(mini === undefined ? {} : { mini }),
      ...(cookies === undefined ? {} : { cookies }),
      ...(deps.browser === undefined ? {} : { browser: deps.browser }),
      log: opts.out,
    });
    const report = parityReport({ app: app.name, origin, mini: a.mini, widths: a.widths, results, targets });
    for (const line of await writeReport(out, report)) opts.out(line);
    opts.out(`report ${join(out, 'report.json')}`);
    return report.passed ? 0 : 1;
  } finally {
    await server.close();
  }
}

/** `lw qa ssr` with `deps`: 0 when every URL passes, 1 when one fails, 2 on a usage or setup problem. */
export async function runSsrCheck(args: readonly string[], opts: QaCommandOptions, deps: SsrDeps = {}): Promise<number> {
  let a: SsrArgs;
  try {
    a = parseSsrArgs(args);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    opts.err(`lw qa ssr: ${err.message}`);
    for (const line of USAGE) opts.err(line);
    return 2;
  }
  const app = pickApp(sectionApps(opts.config ?? {}), a.app);
  if (typeof app === 'string') {
    opts.err(`lw qa ssr: ${app}`);
    return 2;
  }
  if (a.mini && app.miniApp === undefined) {
    opts.err(`lw qa ssr: web app ${app.name} has no miniApp. Set apps.${app.name}.miniApp, or run without --mini.`);
    return 2;
  }
  try {
    return await check(a, app, opts, deps);
  } catch (err) {
    if (!isCodedError(err)) throw err;
    opts.err(`lw qa ssr: ${err.message} (${err.code})`);
    return 1;
  }
}

const ssr: QaSubcommand = {
  name: 'ssr',
  summary: 'the parity check of server-rendered pages: scripts off against hydrated, at 390 and 1440 px',
  run: (args, opts) => runSsrCheck(args, opts),
};

export default ssr;
