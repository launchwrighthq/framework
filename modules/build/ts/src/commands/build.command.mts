// `lw build [app] [--mode MODE]`: the client and server bundles of web apps, and the page budget.
import { relative } from 'node:path';
import { LaunchwrightError, rendersDocuments, type ResolvedApp, sectionApps } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { buildConfig } from '../config.mts';
import { type BuildReport, buildWebApp } from '../services/build-app.mts';
import type { DocumentBudgetOptions } from '../services/document-budget.mts';
import { partytownTargets } from '../services/partytown.mts';

export interface BuildCommandOptions {
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections of the project. Section `apps` holds the resolved apps. */
  config?: Record<string, unknown>;
}

export interface BuildArgs {
  app?: string;
  mode?: string;
}

const USAGE = [
  'usage: lw build [APP] [--mode MODE]',
  '       build the client and server bundles of APP into dist/APP/, or of every web app',
  '       with SSR on, a Mini App or the generated entries, then check the document budget of each page',
];

/** The app and the mode of `lw build`. Throws UsageError for a second app or an unknown flag. */
export function parseBuildArgs(args: readonly string[]): BuildArgs {
  const parsed = parseCommandArgs({ values: ['mode'] }, args);
  if (parsed.positionals.length > 1) throw new UsageError(`one app at most, got ${parsed.positionals.join(', ')}`);
  const [app] = parsed.positionals;
  return { ...(app === undefined ? {} : { app }), ...(parsed.values.mode === undefined ? {} : { mode: parsed.values.mode }) };
}

/**
 * The web apps of project `root` that `lw build` builds: the named one, or each web app whose
 * documents the server renders (`rendersDocuments`: SSR on or the generated entries) or with a
 * Mini App. An app with SSR off and own entries, such as the console, stays out.
 */
export function appsToBuild(root: string, apps: readonly ResolvedApp[], name: string | undefined): ResolvedApp[] {
  if (name === undefined) return apps.filter((a) => a.runtime === 'web' && (rendersDocuments(root, a, a.ssr) || a.miniApp !== undefined));
  const app = apps.find((a) => a.name === name);
  if (app === undefined) throw new UsageError(`the project has no app ${name}; apps: ${apps.map((a) => a.name).join(', ')}`);
  if (app.runtime !== 'web') throw new UsageError(`app ${name} is a ${app.runtime} app; lw build builds web apps`);
  return [app];
}

/** The lines of one build: each output folder on `out`, each page over budget on `err`. */
export function reportLines(root: string, report: BuildReport): { out: string[]; err: string[] } {
  const out = report.outputs.map((o) => {
    const folders = o.server === null ? relative(root, o.client) : `${relative(root, o.client)} and ${relative(root, o.server)}`;
    return `built ${report.app} ${o.target}: ${folders}`;
  });
  const err = report.overBudget.map((p) => `${report.app} ${p.target} page ${p.page} (${p.file}) is over budget: ${p.breaches.join('; ')}`);
  return { out, err };
}

/**
 * The page budget of `lw build`, from section `build` of the raw config sections: the three
 * document keys of `budget`, each with its default. Throws `build.config.invalid` for a bad section.
 */
export function pageBudget(sections: Record<string, unknown>): DocumentBudgetOptions {
  const parsed = buildConfig.safeParse(sections.build);
  if (!parsed.success) {
    throw new LaunchwrightError('build.config.invalid', `Config section build is not valid: ${parsed.error.message}`, { cause: parsed.error });
  }
  const { scriptKbBrotli, maxPreloads, maxStylesheets } = parsed.data.budget;
  return { scriptKbBrotli, maxPreloads, maxStylesheets };
}

async function run(args: string[], opts: BuildCommandOptions): Promise<number> {
  const parsed = parseBuildArgs(args);
  const budget = pageBudget(opts.config ?? {});
  const apps = appsToBuild(opts.cwd, sectionApps(opts.config ?? {}), parsed.app);
  if (apps.length === 0) {
    opts.out('no web app with SSR on, a Mini App or the generated entries; nothing to build');
    return 0;
  }
  const partytown = partytownTargets(opts.config ?? {});
  let over = 0;
  for (const app of apps) {
    const report = await buildWebApp({ root: opts.cwd, app, partytown, budget, ...(parsed.mode === undefined ? {} : { mode: parsed.mode }) });
    const lines = reportLines(opts.cwd, report);
    lines.out.forEach((l) => opts.out(l));
    lines.err.forEach((l) => opts.err(l));
    over += report.overBudget.length;
  }
  return over > 0 ? 1 : 0;
}

const buildCommand = {
  name: 'build',
  summary: 'Build the client and server bundles of the web apps, and check the document budget of each page',
  app: 'none' as const,
  needs: [],
  async run(args: string[], opts: BuildCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(`lw build: ${error.message}`);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (error instanceof LaunchwrightError) {
        opts.err(`lw build: ${error.message}`);
        return 1;
      }
      throw error;
    }
  },
};

export default buildCommand;
