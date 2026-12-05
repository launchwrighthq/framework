// `lw brand`: new brand folders, the build of every derived file, the byte check of the gate,
// the preview page and the brand book.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { LaunchwrightError, sectionApps } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { bookHtml, bookMarkdown } from '../build/services/book.mts';
import { readBrief, type Brief } from '../build/services/brief.mts';
import { brandTokens } from '../build/services/derive.mts';
import { checkPlan, envNote, planBuild, PREVIEW_FILE, writePlan } from '../build/services/project.mts';
import { newBrand, type FontFile } from '../build/services/scaffold.mts';
import { type BrandConfig, brandConfig, withAppDirs } from '../config.mts';
import { BRAND_VARIANTS, type BrandVariant } from '../services/brand-json.mts';
import { BrandLoader } from '../services/loader.mts';

export interface BrandCommandOptions {
  /** The directory that `lw` runs in: the project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections of the project. `lw` passes them; section `brand` is read. */
  config?: Record<string, unknown>;
}

const USAGE = [
  'usage: lw brand new <slug> [--name N] [--title T] [--seed #rrggbb] [--variant V] [--brief FILE]',
  '                           [--font FILE --family NAME [--licence FILE]] [--force] [--root DIR]',
  '                                  write brand/<slug>/: brand.json and the template masters',
  '       lw brand build [--root DIR]  derive every brand file from the masters, into the app folders',
  '       lw brand check [--root DIR]  derive again in memory; exit 1 while a file on disk differs',
  '       lw brand preview [--root DIR]',
  '                                  write brand/preview.html',
  '       lw brand book <slug> [--brief FILE] [--force] [--root DIR]',
  '                                  write the brand book docs/brand/<slug>.md and its page',
  '--root DIR runs on the project in DIR instead of the current one (the lw-brand dry run uses it).',
];

interface Ctx {
  root: string;
  cfg: BrandConfig;
  opts: BrandCommandOptions;
}


function ctxOf(opts: BrandCommandOptions, root: string | undefined): Ctx {
  const section = opts.config?.brand ?? {};
  const parsed = brandConfig.safeParse(section);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = `brand.${issue?.path.map(String).join('.') ?? ''}`;
    throw new LaunchwrightError('brand.config', `config key "${key}" ${issue?.message ?? 'is invalid'}`, { cause: parsed.error, context: { key } });
  }
  return { root: resolve(opts.cwd, root ?? '.'), cfg: withAppDirs(parsed.data, sectionApps(opts.config ?? {})), opts };
}

const shown = (ctx: Ctx, path: string) => relative(ctx.root, path) || '.';

async function readFont(file: string, family: string, licence: string | undefined, cwd: string): Promise<FontFile> {
  const path = resolve(cwd, file);
  const licencePath = licence === undefined ? ['OFL.txt', 'LICENSE', 'LICENSE.txt'].map((n) => join(dirname(path), n)).find((p) => existsSync(p)) : resolve(cwd, licence);
  if (licencePath === undefined) {
    throw new LaunchwrightError('brand.font.licence', `no licence beside ${path}; pass --licence FILE, because a brand face ships with its licence`, { context: { file: path } });
  }
  try {
    return { family, name: basename(path), bytes: await readFile(path), licenceName: basename(licencePath), licence: await readFile(licencePath) };
  } catch (cause) {
    throw new LaunchwrightError('brand.font', `cannot read the font ${path} or its licence ${licencePath}`, { cause, context: { file: path } });
  }
}

async function runNew(args: string[], opts: BrandCommandOptions): Promise<number> {
  const { values, switches, positionals } = parseCommandArgs(
    { values: ['root', 'name', 'title', 'seed', 'variant', 'brief', 'font', 'family', 'licence'], switches: ['force'] },
    args,
  );
  const [slug] = positionals;
  if (slug === undefined || positionals.length > 1 || (values.font !== undefined && values.family === undefined)) return usage(opts);
  if (values.variant !== undefined && !(BRAND_VARIANTS as readonly string[]).includes(values.variant)) {
    opts.err(`--variant ${values.variant} is not one of ${BRAND_VARIANTS.join(', ')}`);
    return 2;
  }
  const ctx = ctxOf(opts, values.root);
  const brief = values.brief === undefined ? undefined : await readBrief(resolve(opts.cwd, values.brief));
  const written = await newBrand({
    root: ctx.root,
    cfg: ctx.cfg,
    slug,
    ...(values.name === undefined ? {} : { name: values.name }),
    ...(values.title === undefined ? {} : { title: values.title }),
    ...(values.seed === undefined ? {} : { seed: values.seed }),
    ...(values.variant === undefined ? {} : { variant: values.variant as BrandVariant }),
    ...(brief === undefined ? {} : { brief }),
    ...(values.font === undefined ? {} : { font: await readFont(values.font, values.family ?? '', values.licence, opts.cwd) }),
    force: switches.has('force'),
  });
  for (const path of written) opts.out(`wrote ${shown(ctx, path)}`);
  opts.out(`next: replace the template masters with the chosen ones, then run lw brand build`);
  return 0;
}

async function runBuild(args: string[], opts: BrandCommandOptions): Promise<number> {
  const { values, positionals } = parseCommandArgs({ values: ['root'] }, args);
  if (positionals.length > 0) return usage(opts);
  const ctx = ctxOf(opts, values.root);
  const plan = await planBuild(ctx.root, ctx.cfg);
  const written = await writePlan(plan);
  for (const path of written) opts.out(`wrote ${shown(ctx, path)}`);
  opts.out(`brand build: ${plan.slugs.length} brands, ${plan.files.length} files, ${written.length} written`);
  return 0;
}

async function runCheck(args: string[], opts: BrandCommandOptions): Promise<number> {
  const { values, positionals } = parseCommandArgs({ values: ['root'] }, args);
  if (positionals.length > 0) return usage(opts);
  const ctx = ctxOf(opts, values.root);
  const plan = await planBuild(ctx.root, ctx.cfg);
  const stale = await checkPlan(plan);
  if (stale.length === 0) {
    opts.out(`brand check: ${plan.files.length} files match the masters`);
    return 0;
  }
  for (const s of stale) opts.out(`${shown(ctx, s.path)}: ${s.reason}; run lw brand build`);
  const note = await envNote(plan);
  if (note !== null) opts.out(`note: ${note}`);
  return 1;
}

async function runPreview(args: string[], opts: BrandCommandOptions): Promise<number> {
  const { values, positionals } = parseCommandArgs({ values: ['root'] }, args);
  if (positionals.length > 0) return usage(opts);
  const ctx = ctxOf(opts, values.root);
  const plan = await planBuild(ctx.root, ctx.cfg);
  const file = plan.files.find((f) => basename(f.path) === PREVIEW_FILE && dirname(f.path) === resolve(ctx.root, ctx.cfg.dir));
  if (file === undefined) throw new LaunchwrightError('brand.preview', 'the build plan has no preview page');
  await mkdir(dirname(file.path), { recursive: true });
  await writeFile(file.path, file.bytes);
  opts.out(`wrote ${shown(ctx, file.path)}`);
  return 0;
}

async function runBook(args: string[], opts: BrandCommandOptions): Promise<number> {
  const { values, switches, positionals } = parseCommandArgs({ values: ['root', 'brief'], switches: ['force'] }, args);
  const [slug] = positionals;
  if (slug === undefined || positionals.length > 1) return usage(opts);
  const ctx = ctxOf(opts, values.root);
  const loaded = await new BrandLoader(resolve(ctx.root, ctx.cfg.dir)).load(slug);
  const brief: Brief | undefined = values.brief === undefined ? undefined : await readBrief(resolve(opts.cwd, values.brief));
  const md = resolve(ctx.root, ctx.cfg.docs, `${slug}.md`);
  if (existsSync(md) && !switches.has('force')) {
    opts.err(`${shown(ctx, md)} exists; edit it, or pass --force to write it again`);
    return 1;
  }
  const text = bookMarkdown(slug, loaded.brand, brandTokens(loaded.brand), brief);
  await mkdir(dirname(md), { recursive: true });
  await writeFile(md, text);
  const html = md.replace(/\.md$/, '.html');
  await writeFile(html, bookHtml(text, `${loaded.brand.name} brand book`));
  opts.out(`wrote ${shown(ctx, md)}`);
  opts.out(`wrote ${shown(ctx, html)}`);
  return 0;
}

function usage(opts: BrandCommandOptions): number {
  for (const line of USAGE) opts.err(line);
  return 2;
}

const SUBCOMMANDS: Record<string, (args: string[], opts: BrandCommandOptions) => Promise<number>> = {
  new: runNew,
  build: runBuild,
  check: runCheck,
  preview: runPreview,
  book: runBook,
};

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const brandCommand = {
  name: 'brand',
  summary: 'Create brand folders, build and check the derived brand files, and write the brand book',
  async run(args: string[], opts: BrandCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    const run = subcommand === undefined ? undefined : SUBCOMMANDS[subcommand];
    if (run === undefined) return usage(opts);
    try {
      return await run(rest, opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(error.message);
        return usage(opts);
      }
      if (error instanceof LaunchwrightError) {
        opts.err(`lw brand ${subcommand}: ${error.message}`);
        return 1;
      }
      throw error;
    }
  },
};

export default brandCommand;
