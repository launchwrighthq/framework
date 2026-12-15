// What every `lw assets` subcommand reads: the options that `lw` passes, the `assets` section, the
// checkout, and the stores of the chosen sets with their credentials.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs } from '@launchwrighthq/kernel/args';
import { type AssetsConfig, assetsConfig } from '../config.mts';
import { type Checkout, checkoutOf, trackedFiles } from '../services/checkout.mts';
import { storeCredentials } from '../services/credentials.mts';
import type { SetReport } from '../services/report.mts';
import { type NamedSet, selectSets } from '../services/sets.mts';
import { readState, type SyncState } from '../services/state.mts';
import { type OpenStore, type StoreHandle, storeListsSha256, storeOpener } from '../services/stores.mts';

export interface AssetsCommandOptions {
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections of the project. Section `assets` is read. */
  config?: Record<string, unknown>;
  /** The values of the env file of `--env`. */
  envValues?: Record<string, string>;
  /** The env file of `--env`, relative to the project root. */
  envFile?: string;
  /** Builds the driver of a store. Default: the storage driver of its config. */
  openStore?: OpenStore;
  /** The checkout facts. Default: read from git. */
  checkout?: Checkout;
}

/** Section `assets` of the config. A bad section throws `assets.config` and names the field. */
export function assetsSection(config: Record<string, unknown> | undefined): AssetsConfig {
  const parsed = assetsConfig.safeParse(config?.assets ?? {});
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const key = ['assets', ...(issue?.path.map(String) ?? [])].join('.');
  throw new LaunchwrightError('assets.config', `config key "${key}" ${issue?.message ?? 'is invalid'}`, { cause: parsed.error, context: { key } });
}

/** One run of a subcommand: the sets, the flags and the checkout. */
export interface AssetsRun {
  cfg: AssetsConfig;
  checkout: Checkout;
  sets: NamedSet[];
  /** The files that git tracks in the set folders. A set leaves them to git. */
  tracked: ReadonlySet<string>;
  apply: boolean;
  force: boolean;
}

/** Parses the args of a subcommand and selects its sets. `transfer` allows `--apply` and `--force`. */
export async function prepare(args: readonly string[], opts: AssetsCommandOptions, select: { mode?: 'locked'; transfer: boolean }): Promise<AssetsRun> {
  const switches: ReadonlyArray<'apply' | 'force'> = select.transfer ? ['apply', 'force'] : [];
  const parsed = parseCommandArgs<never, 'apply' | 'force'>({ switches }, args);
  const cfg = assetsSection(opts.config);
  const sets = selectSets(cfg, parsed.positionals, select.mode);
  const checkout = opts.checkout ?? checkoutOf(opts.cwd);
  const tracked = trackedFiles(checkout, sets.flatMap((s) => s.set.paths));
  return { cfg, checkout, sets, tracked, apply: parsed.switches.has('apply'), force: parsed.switches.has('force') };
}

/** The stores of `sets`, by default the sets of `run`, each opened once. A missing credential throws before any transfer. */
export async function openStores(run: AssetsRun, opts: AssetsCommandOptions, sets: readonly NamedSet[] = run.sets): Promise<Map<string, StoreHandle>> {
  const names = [...new Set(sets.map((s) => s.set.store))];
  const stores = Object.fromEntries(names.map((n) => [n, run.cfg.stores[n]!]));
  const source = { values: opts.envValues ?? {}, envFile: opts.envFile ?? '.env.local', root: run.checkout.root, main: run.checkout.main };
  const credentials = await storeCredentials(stores, source);
  const open = opts.openStore ?? storeOpener(opts.cwd);
  const out = new Map<string, StoreHandle>();
  for (const name of names) {
    const store = run.cfg.stores[name]!;
    out.set(name, { name, driver: await open(name, store, credentials[name] ?? {}), prefix: store.prefix ?? '', listsSha256: storeListsSha256(store) });
  }
  return out;
}

/** The sync state of the checkout. */
export function checkoutState(run: AssetsRun): Promise<SyncState> {
  return readState(run.checkout.root);
}

/** Prints each set report and returns the exit code: 1 when any set has a problem. */
export function printReports(reports: readonly SetReport[], run: AssetsRun, opts: AssetsCommandOptions): number {
  for (const report of reports) {
    const set = run.cfg.sets[report.set];
    opts.out(`${report.set} (${set?.mode ?? 'set'}, store ${set?.store ?? '-'}): ${report.summary}`);
    for (const line of report.lines) opts.out(line);
  }
  return reports.some((r) => r.problems > 0) ? 1 : 0;
}
