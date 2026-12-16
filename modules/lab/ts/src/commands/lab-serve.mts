// `lw lab open` and `lw lab shot`: the Lab server of the project, and the shots of the frames of a
// `ui` experiment through that server.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { listExperiments, readExperiment } from '../services/experiments.mts';
import { type LabServer, type LabServerOptions, startLabServer } from '../services/server.mts';
import { labDeviceList } from '../ui/services/devices.mts';
import { takeShots } from '../ui/services/shots.mts';
import { type LabCommandOptions, type LabCtx, labCtx } from './lab-context.mts';

function localesOf(config: Record<string, unknown> | undefined): string[] {
  const locales = (config?.i18n as { locales?: unknown } | undefined)?.locales;
  return Array.isArray(locales) && locales.every((l) => typeof l === 'string') && locales.length > 0 ? locales : ['en'];
}

/** The Lab app part of a server that only serves frames: no app Vite server starts. */
const NO_APP: NonNullable<LabServerOptions['app']> = async () => ({
  handle: (_req, _res, next) => next(),
  close: async () => undefined,
  sdk: async () => '',
});

/** The theme name of config section `ui`, or `default`. */
export function themeOf(config: Record<string, unknown> | undefined): string {
  const theme = (config?.ui as { theme?: unknown } | undefined)?.theme;
  return typeof theme === 'string' && theme !== '' ? theme : 'default';
}

function serve(ctx: LabCtx, extra: Partial<LabServerOptions> = {}): Promise<LabServer> {
  const { config, server, err } = ctx.opts;
  return startLabServer(ctx.root, ctx.cfg, { ...server, qa: config?.qa, locales: localesOf(config), theme: themeOf(config), log: err, ...extra });
}

/** The slug that `part` names: the slug itself, or the one slug that holds `part`. */
export async function resolveSlug(root: string, part: string): Promise<string> {
  const slugs = (await listExperiments(root)).map((e) => e.slug);
  if (slugs.includes(part)) return part;
  const found = slugs.filter((s) => s.includes(part));
  if (found.length === 1) return found[0] as string;
  const why = found.length === 0 ? `no experiment in lab/ has "${part}" in its slug` : `"${part}" is part of ${found.join(', ')}; give more of the slug`;
  throw new LaunchwrightError('lab.slug.unknown', why, { context: { part, found } });
}

function untilSignal(): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      process.off('SIGINT', done);
      process.off('SIGTERM', done);
      resolve();
    };
    process.once('SIGINT', done);
    process.once('SIGTERM', done);
  });
}

export async function runOpen(args: string[], opts: LabCommandOptions): Promise<number> {
  const { positionals } = parseCommandArgs({}, args);
  if (positionals.length > 1) throw new UsageError(`lw lab open takes one slug, not ${positionals.join(' ')}`);
  const ctx = labCtx(opts);
  const slug = positionals[0] === undefined ? undefined : await resolveSlug(ctx.root, positionals[0]);
  const server = await serve(ctx);
  try {
    opts.out(`Lab: ${server.url}${slug === undefined ? '' : `${slug}/`}`);
    opts.out('Press Ctrl+C to stop.');
    await (opts.untilStop ?? untilSignal)();
  } finally {
    await server.close();
  }
  return 0;
}

/**
 * Takes the shots of `lab/<slug>` through a Lab server that runs only for them. Gives the file
 * names. Only a `ui` experiment without a custom page has frames.
 */
export async function shootExperiment(ctx: LabCtx, slug: string): Promise<string[]> {
  const experiment = await readExperiment(ctx.root, slug);
  if (experiment.type !== 'ui' || experiment.custom !== undefined) {
    throw new LaunchwrightError('lab.shot.type', `lab/${slug} has no live frames; shots are for a ui experiment without a custom page`, { context: { slug } });
  }
  const devices = Object.fromEntries(labDeviceList(ctx.cfg, ctx.opts.config?.qa).map((d) => [d.name, d]));
  const server = await serve(ctx, { app: NO_APP });
  try {
    return await takeShots(ctx.root, slug, { url: new URL(server.url).origin, devices });
  } finally {
    await server.close();
  }
}

/** True when `lw lab pick` takes the shots of the experiment first. */
export async function hasFrames(root: string, slug: string): Promise<boolean> {
  const experiment = await readExperiment(root, slug);
  return experiment.type === 'ui' && experiment.custom === undefined;
}

export async function runShot(args: string[], opts: LabCommandOptions): Promise<number> {
  const { positionals } = parseCommandArgs({}, args);
  const [slug] = positionals;
  if (slug === undefined || positionals.length > 1) throw new UsageError('lw lab shot takes one slug');
  const ctx = labCtx(opts);
  const files = await shootExperiment(ctx, slug);
  for (const file of files) opts.out(`wrote lab/${slug}/shots/${file}`);
  opts.out(`lab shot: ${files.length} shots of lab/${slug}`);
  return 0;
}
