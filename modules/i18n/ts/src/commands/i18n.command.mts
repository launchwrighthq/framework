// `lw i18n`: the standalone segment file, the drift manifest, the translation check and the LLM
// translation run.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { type Container, createApp, LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { i18nProvider } from '../provider.mts';
import { checkCatalogs } from '../services/check.mts';
import { type CatalogSet, readCatalogs, readManifest } from '../services/files.mts';
import { translateProject } from '../services/llm.mts';
import { sourceHashes } from '../services/hashes.mts';
import { baseOf, createLocaleRegistry } from '../services/registry.mts';
import { createSegmentRule } from '../services/segments.mts';
import { renderStandaloneSegments } from '../services/standalone.mts';

export interface I18nCommandOptions {
  /** The directory that `lw` runs in. Relative paths resolve against it. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The project config sections. `translate` boots its own app from them when `app` is not given. */
  config?: Record<string, unknown>;
  /** A booted app with the `i18n` and `llm` providers, for `translate`. */
  app?: Pick<Container, 'get'>;
}

const USAGE = [
  'usage: lw i18n segments [--dir DIR] [--locales a,b] [--default TAG] [--legacy seg=TAG,...] [--out FILE]',
  '                        write the segment rule as a standalone ES module (default: i18n.segments.mjs)',
  '       lw i18n hashes   [--dir DIR] [--source TAG] [--manifest FILE]',
  '                        write the drift manifest of the source catalogs (default: DIR/i18n.hashes.json)',
  '       lw i18n check    [--dir DIR] [--source TAG] [--manifest FILE] [--locales a,b]',
  '                        list drifted keys, keys missing per locale and invalid ICU messages',
  '       lw i18n translate [--locale a,b] [--dry-run]',
  '                        translate missing, drifted and invalid keys through the llm task i18n.translate',
  '       DIR holds <locale>/<namespace>.json (default: locales)',
];

const FLAGS: Record<string, string[]> = {
  segments: ['dir', 'locales', 'default', 'legacy', 'out'],
  hashes: ['dir', 'source', 'manifest'],
  check: ['dir', 'source', 'manifest', 'locales'],
  translate: ['locale', 'dry-run'],
};

/** Flags without a value. */
const SWITCHES = new Set(['dry-run']);

/** The flags of `sub`, with `true` for each switch that is given. */
function parseFlags(sub: string, args: string[]): Record<string, string> {
  const allowed = FLAGS[sub] ?? [];
  const parsed = parseCommandArgs({ values: allowed.filter((f) => !SWITCHES.has(f)), switches: allowed.filter((f) => SWITCHES.has(f)) }, args);
  if (parsed.positionals.length > 0) throw new UsageError(`unknown argument ${parsed.positionals[0]}`);
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed.values)) {
    if (value === '') throw new UsageError(`--${name} needs a value`);
    if (value !== undefined) out[name] = value;
  }
  for (const name of parsed.switches) out[name] = 'true';
  return out;
}

const list = (value: string | undefined): string[] | undefined =>
  value === undefined ? undefined : value.split(',').map((s) => s.trim()).filter((s) => s !== '');

function legacyMap(value: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of list(value) ?? []) {
    const [segment, tag] = pair.split('=');
    if (!segment || !tag) throw new UsageError(`--legacy entry "${pair}" must be segment=TAG`);
    out[segment] = tag;
  }
  return out;
}

function sourceOf(flags: Record<string, string>, catalogs: CatalogSet): string {
  if (flags.source) return flags.source;
  const english = Object.keys(catalogs).filter((locale) => baseOf(locale) === 'en');
  if (english.length !== 1) throw new UsageError('cannot tell the source locale from the catalog folders; pass --source TAG');
  return english[0]!;
}

const at = (cwd: string, path: string): string => (isAbsolute(path) ? path : join(cwd, path));
const catalogDir = (flags: Record<string, string>, cwd: string): string => at(cwd, flags.dir ?? 'locales');
const manifestFile = (flags: Record<string, string>, cwd: string): string =>
  flags.manifest ? at(cwd, flags.manifest) : join(catalogDir(flags, cwd), 'i18n.hashes.json');

async function segments(flags: Record<string, string>, opts: I18nCommandOptions): Promise<number> {
  const locales = list(flags.locales) ?? Object.keys(await readCatalogs(catalogDir(flags, opts.cwd)));
  const rule = createSegmentRule({ locales, legacy: legacyMap(flags.legacy) });
  const defaultLocale = flags.default ?? locales[0]!;
  if (!locales.includes(defaultLocale)) throw new UsageError(`--default ${defaultLocale} is not one of the locales`);
  const registry = createLocaleRegistry();
  const file = at(opts.cwd, flags.out ?? 'i18n.segments.mjs');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, renderStandaloneSegments({ rule, defaultLocale, dir: registry.dir }));
  opts.out(`wrote ${file} (${locales.length} locales)`);
  return 0;
}

async function hashes(flags: Record<string, string>, opts: I18nCommandOptions): Promise<number> {
  const catalogs = await readCatalogs(catalogDir(flags, opts.cwd));
  const source = sourceOf(flags, catalogs);
  const manifest = sourceHashes(catalogs[source] ?? {});
  const file = manifestFile(flags, opts.cwd);
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
  opts.out(`wrote ${file} (${Object.keys(manifest).length} keys of ${source})`);
  return 0;
}

async function check(flags: Record<string, string>, opts: I18nCommandOptions): Promise<number> {
  const catalogs = await readCatalogs(catalogDir(flags, opts.cwd));
  const sourceLocale = sourceOf(flags, catalogs);
  const file = manifestFile(flags, opts.cwd);
  const manifest = await readManifest(file);
  if (manifest === undefined) opts.err(`no manifest at ${file}; run lw i18n hashes after the translations are current`);
  const locales = list(flags.locales);
  const report = checkCatalogs(catalogs, { sourceLocale, manifest, ...(locales ? { locales } : {}) });
  for (const key of report.drifted) opts.out(`drifted ${key}`);
  for (const [locale, keys] of Object.entries(report.missing)) for (const key of keys) opts.out(`missing ${locale} ${key}`);
  for (const item of report.invalid) opts.out(`invalid ${item.locale} ${item.key}: ${item.reason}`);
  const count = report.drifted.length + Object.values(report.missing).flat().length + report.invalid.length;
  if (count === 0 && manifest !== undefined) opts.out(`${Object.keys(manifest).length} keys checked, no findings`);
  return count === 0 && manifest !== undefined ? 0 : 1;
}

/**
 * A booted app with the `llm` service for `translate`: `opts.app`, or an app of the `db`, `secrets`
 * (with a `secrets` section), `cache` (with a `cache` section), `llm` and `i18n` providers over
 * `opts.config`. `LW_ENV` names the env as for `lw`.
 */
async function translationApp(opts: I18nCommandOptions): Promise<{ app: Pick<Container, 'get'>; close(): Promise<void> }> {
  if (opts.app) return { app: opts.app, close: async () => undefined };
  const config = opts.config ?? {};
  const db = await optionalPeer('@launchwrighthq/db', () => import('@launchwrighthq/db'));
  if (db === undefined) throw new LaunchwrightError('i18n.db.missing', 'The llm module needs the db module; run lw add db');
  const store = await optionalPeer('@launchwrighthq/llm/store', () => import('@launchwrighthq/llm/store'));
  if (store === undefined) throw new LaunchwrightError('i18n.llm.missing', 'The translation needs the llm module; run lw add llm');
  const secrets = 'secrets' in config ? await optionalPeer('@launchwrighthq/secrets', () => import('@launchwrighthq/secrets')) : undefined;
  const cache = 'cache' in config ? await optionalPeer('@launchwrighthq/cache', () => import('@launchwrighthq/cache')) : undefined;
  const providers = [db.dbProvider, ...(secrets ? [secrets.secretsProvider] : []), ...(cache ? [cache.cacheProvider] : []), store.llmProvider, i18nProvider];
  const env = process.env['LW_ENV'];
  const app = createApp({ providers, config, ...(env ? { env } : {}) });
  await app.boot();
  return { app, close: () => app.shutdown() };
}

async function translate(flags: Record<string, string>, opts: I18nCommandOptions): Promise<number> {
  const locales = list(flags.locale);
  const dryRun = flags['dry-run'] === 'true';
  const { app, close } = await translationApp(opts);
  try {
    const report = await translateProject(app, { cwd: opts.cwd, dryRun, actor: 'cli:lw i18n translate', ...(locales ? { locales } : {}) });
    for (const [locale, keys] of Object.entries(report.work)) {
      const done = Object.keys(report.translated[locale] ?? {}).length;
      opts.out(`${locale}: ${keys.length} keys to translate, ${done} translated`);
    }
    for (const r of report.rejected) opts.out(`rejected ${r.locale} ${r.key}: ${r.reason}`);
    for (const file of report.written) opts.out(`wrote ${file}`);
    if (report.manifestWritten) opts.out('wrote the drift manifest');
    if (dryRun) opts.out('dry run: no file written');
    return report.rejected.length === 0 ? 0 : 1;
  } finally {
    await close();
  }
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const i18nCommand = {
  name: 'i18n',
  summary: 'Write the standalone segment rule and the drift manifest, check the translations, and translate through the llm module',
  subcommands: { translate: { app: 'boot' as const, withModules: ['llm'] } },
  async run(args: string[], opts: I18nCommandOptions): Promise<number> {
    const [sub, ...rest] = args;
    const handlers: Record<string, (flags: Record<string, string>, opts: I18nCommandOptions) => Promise<number>> = { segments, hashes, check, translate };
    const handler = sub !== undefined && Object.hasOwn(handlers, sub) ? handlers[sub] : undefined;
    try {
      if (!handler) throw new UsageError(sub === undefined ? 'no subcommand' : `unknown subcommand ${sub}`);
      return await handler(parseFlags(sub!, rest), opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(`lw i18n: ${error.message}`);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (error instanceof LaunchwrightError) {
        opts.err(`lw i18n: ${error.message}`);
        return 1;
      }
      throw error;
    }
  },
};

export default i18nCommand;
