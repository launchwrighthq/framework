// `lw llm`: the price table, the probe, and the prompt folder.
import { createDb, type Db, dbConfig } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { type LlmConfig, llmConfig } from '../../config.mts';
import { envKeys } from '../../services/env-config.mts';
import { LlmManager } from '../../services/manager.mts';
import type { Price } from '../../services/prices.mts';
import { probe } from '../../services/probe.mts';
import { promptDirs } from '../../services/prompt-dirs.mts';
import { PromptLibrary } from '../../services/prompts.mts';
import { PriceBook } from '../services/prices.mts';

export interface LlmCommandOptions {
  /** The project folder. A relative prompt folder resolves against it. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The project config: sections `llm` and `db`. */
  config?: Record<string, unknown>;
  /** Reads an API key by its reference, for `probe`. Default: the env key of that name in the CLI process. */
  keys?: (ref: string) => Promise<string | undefined>;
  /** The fetch of the drivers, for `probe`. Tests pass a fixture replay. */
  fetch?: typeof fetch;
  /** Opens the database for `prices`. Default: `createDb` from config `db`. */
  connect?: () => Promise<Db>;
  now?: () => Date;
}

const USAGE = [
  'usage: lw llm prices list [--at <iso date>]               list the rates (in force at the date)',
  '       lw llm prices set <driver> <model> [--input N] [--output N] [--cache-read N] [--cache-write N]',
  '                         [--image N] [--kchars N] [--minute N] [--from <iso date>] [--source <text>]',
  '                                                          add a rate in USD (per million tokens, image, 1,000 chars, minute)',
  '       lw llm probe [--profile <name>]... [--no-schema]   list models, probe schema enforcement, report bad chains',
  '       lw llm prompts list                                each call: name, hash, task, description',
  '       lw llm prompts check                               hold every file of each prompt folder to the format',
];

const PRICE_FLAGS = {
  input: 'inputUsdPerMtok',
  output: 'outputUsdPerMtok',
  'cache-read': 'cacheReadUsdPerMtok',
  'cache-write': 'cacheWriteUsdPerMtok',
  image: 'usdPerImage',
  kchars: 'usdPerKchars',
  minute: 'usdPerMinute',
} as const satisfies Record<string, keyof Price>;

const PRICE_NAMES = Object.keys(PRICE_FLAGS) as (keyof typeof PRICE_FLAGS)[];

function dateOf(text: string, flag: string): Date {
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) throw new UsageError(`Option ${flag} needs an ISO date, not "${text}".`);
  return d;
}

function llmSection(opts: LlmCommandOptions): LlmConfig {
  const parsed = llmConfig.safeParse(opts.config?.['llm'] ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new LaunchwrightError('llm.command.config', `config key llm.${issue?.path.join('.')} ${issue?.message}`);
  }
  return parsed.data;
}

async function openDb(opts: LlmCommandOptions): Promise<Db> {
  if (opts.connect) return opts.connect();
  return createDb(dbConfig.parse(opts.config?.['db'] ?? {}));
}

const fmt = (v: number | null | undefined): string => (v === null || v === undefined ? '-' : String(v));

async function prices(args: string[], opts: LlmCommandOptions): Promise<number> {
  const [sub, ...rest] = args;
  const db = await openDb(opts);
  try {
    const book = new PriceBook(db, { cacheMs: 0 });
    if (sub === 'list') {
      const at = parseCommandArgs({ values: ['at'] }, rest).values.at;
      const rows = await book.list(at ? { at: dateOf(at, '--at') } : {});
      opts.out('driver\tmodel\tfrom\tinput/Mtok\toutput/Mtok\tcache-read/Mtok\tcache-write/Mtok\timage\t1k-chars\tminute\tsource');
      for (const r of rows) {
        opts.out(
          [r.driver, r.model, r.effectiveFrom.toISOString(), fmt(r.inputUsdPerMtok), fmt(r.outputUsdPerMtok), fmt(r.cacheReadUsdPerMtok), fmt(r.cacheWriteUsdPerMtok), fmt(r.usdPerImage), fmt(r.usdPerKchars), fmt(r.usdPerMinute), r.source || '-'].join('\t'),
        );
      }
      return 0;
    }
    if (sub === 'set') {
      const { positionals: words, values } = parseCommandArgs({ values: [...PRICE_NAMES, 'from', 'source'] }, rest);
      const [driver, model] = words;
      if (!driver || !model || words.length !== 2) {
        opts.err('usage: lw llm prices set <driver> <model> [--input N] ...');
        return 2;
      }
      const price: Omit<Price, 'effectiveFrom'> & { effectiveFrom?: Date } = { driver, model };
      for (const name of PRICE_NAMES) {
        const v = values[name];
        if (v === undefined) continue;
        const n = Number(v);
        if (v.trim() === '' || !Number.isFinite(n)) throw new UsageError(`Option --${name} needs a number, not "${v}".`);
        (price as Record<string, unknown>)[PRICE_FLAGS[name]] = n;
      }
      if (values.from !== undefined) price.effectiveFrom = dateOf(values.from, '--from');
      if (values.source !== undefined) price.source = values.source;
      if (!Object.values(PRICE_FLAGS).some((k) => price[k] !== undefined)) {
        opts.err('lw llm prices set needs at least one rate, for example --input 3 --output 15');
        return 2;
      }
      if (!price.effectiveFrom && opts.now) price.effectiveFrom = opts.now();
      const saved = await book.set(price);
      opts.out(`set ${saved.driver} ${saved.model} from ${saved.effectiveFrom.toISOString()}`);
      return 0;
    }
  } finally {
    await db.close();
  }
  for (const line of USAGE) opts.err(line);
  return 2;
}

async function runProbe(args: string[], opts: LlmCommandOptions): Promise<number> {
  const cfg = llmSection(opts);
  const parsed = parseCommandArgs({ switches: ['no-schema'], repeated: ['profile'] }, args);
  const manager = new LlmManager(cfg, { keys: opts.keys ?? envKeys(process.env), ...(opts.fetch ? { fetch: opts.fetch } : {}) });
  const only = parsed.lists.profile;
  const report = await probe(manager, cfg, { ...(only.length > 0 ? { profiles: only } : {}), schema: !parsed.switches.has('no-schema') });
  for (const p of report.profiles) {
    const models = p.models ? `${p.models.length} models` : 'no model list';
    const listed = p.defaultModelListed === null ? '' : p.defaultModelListed ? ', default model listed' : ', default model NOT listed';
    opts.out(`profile ${p.profile} (${p.driver}): ${models}${listed}; schema ${p.schema}${p.detail ? `; ${p.detail}` : ''}`);
  }
  for (const r of report.routing) opts.out(`chain ${r.key}: ${r.reason}`);
  const bad = report.routing.length > 0 || report.profiles.some((p) => p.schema === 'error' || p.defaultModelListed === false);
  return bad ? 1 : 0;
}

function prompts(args: string[], opts: LlmCommandOptions): number {
  const folders = promptDirs(llmSection(opts), opts.cwd).map((d) => ({ label: d.app === undefined ? '' : `${d.app}: `, lib: new PromptLibrary(d.path) }));
  if (folders.length === 0) {
    opts.err('config keys llm.prompts.dir and llm.prompts.dirs are not set');
    return 2;
  }
  if (args[0] === 'list') {
    for (const { label, lib } of folders) {
      for (const name of lib.names()) {
        const call = lib.load(name);
        opts.out(`${label}${name}\t${call.hash}\t${call.task}\t${call.description}`);
      }
    }
    return 0;
  }
  if (args[0] === 'check') {
    const faults = folders.flatMap(({ label, lib }) => lib.checkAll().map((fault) => `${label}${fault}`));
    for (const f of faults) opts.out(f);
    if (faults.length === 0) opts.out(`${folders.reduce((sum, { lib }) => sum + lib.files().length, 0)} prompt files checked, no faults`);
    return faults.length === 0 ? 0 : 1;
  }
  for (const line of USAGE) opts.err(line);
  return 2;
}

async function run(args: string[], opts: LlmCommandOptions): Promise<number> {
  const [group, ...rest] = args;
  if (group === 'prices') return prices(rest, opts);
  if (group === 'probe') return runProbe(rest, opts);
  if (group === 'prompts') return prompts(rest, opts);
  for (const line of USAGE) opts.err(line);
  return 2;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const llmCommand = {
  name: 'llm',
  summary: 'Edit the LLM price table, probe the profiles, and check the prompt folder',
  async run(args: string[], opts: LlmCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${error.message}`);
      return 1;
    }
  },
};

export default llmCommand;
