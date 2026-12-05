// `lw lab run` and `lw lab stop`. A run of a model or Python data experiment gets the settings of
// `lw-lab` on its stdin: the sections `lab` and `llm`, and the API key of each `llm` `keyRef`.
import { resolve } from 'node:path';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import type { RunFlags } from '../services/cost.mts';
import type { StorageReader } from '../services/data-input.mts';
import { type LineSpawner, spawnLines } from '../services/python-run.mts';
import { runExperiment, stopExperiment } from '../services/runs.mts';
import { type LabCommandOptions, type LabCtx, labCtx } from './lab-context.mts';

export interface LabRunOptions extends LabCommandOptions {
  /** Reads the `input.json` keys of a data run, in TS and in Python. Without it, such a run refuses. */
  readStorage?: StorageReader;
}

/** Every `keyRef` string in `value`, at any depth. */
export function keyRefs(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keyRefs);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, v]) => (key === 'keyRef' && typeof v === 'string' ? [v] : keyRefs(v)));
}

/**
 * The settings of `lw-lab`. The lab writes files in `lab/` only, so the `llm` ledger and the
 * prompt overrides, which write and read database tables, are off for a lab run.
 */
export function runSettings(ctx: LabCtx): Record<string, unknown> {
  const llm = ctx.opts.config?.llm as Record<string, unknown> | undefined;
  if (llm === undefined) return { lab: ctx.cfg };
  const env = ctx.opts.envValues ?? {};
  const keys = Object.fromEntries(keyRefs(llm).flatMap((ref) => (env[ref] === undefined ? [] : [[ref, env[ref]]])));
  const ledger = { ...(llm.ledger as object | undefined), enabled: false };
  const prompts = { ...(llm.prompts as object | undefined), overrides: false };
  return { lab: ctx.cfg, llm: { ...llm, ledger, prompts }, keys };
}

/**
 * With `--root`, `lw-lab` still runs in the project, whose Python environment and relative config
 * paths (such as `llm.prompts.dir`) it needs, and reads the lab folder of `--root`.
 */
export function inProject(project: string, root: string, spawn: LineSpawner = spawnLines): LineSpawner {
  return (command, args, o) => spawn(command, [...args, '--root', root], { ...o, cwd: project });
}

function numberOf(flag: string, value: string): number {
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n)) throw new UsageError(`--${flag} ${value} is not a number`);
  return n;
}

export function runFlags(values: Partial<Record<'max-usd' | 'concurrency' | 'baseline', string>>, switches: ReadonlySet<string>): RunFlags {
  return {
    ...(switches.has('dry-run') ? { dryRun: true } : {}),
    ...(switches.has('allow-network') ? { allowNetwork: true } : {}),
    ...(switches.has('rent') ? { rent: true } : {}),
    ...(values['max-usd'] === undefined ? {} : { maxUsd: numberOf('max-usd', values['max-usd']) }),
    ...(values.concurrency === undefined ? {} : { concurrency: values.concurrency.split(',').map((c) => numberOf('concurrency', c)) }),
    ...(values.baseline === undefined ? {} : { baseline: values.baseline }),
  };
}

export async function runRun(args: string[], opts: LabRunOptions): Promise<number> {
  const { values, switches, positionals } = parseCommandArgs(
    { values: ['max-usd', 'concurrency', 'baseline'], switches: ['dry-run', 'allow-network', 'rent'] },
    args,
  );
  const [slug] = positionals;
  if (slug === undefined || positionals.length > 1) throw new UsageError('lw lab run takes one slug');
  const ctx = labCtx(opts);
  const outcome = await runExperiment(ctx.root, slug, runFlags(values, switches), {
    settings: runSettings(ctx),
    out: opts.out,
    err: opts.err,
    ...(opts.readStorage ? { readStorage: opts.readStorage } : {}),
    ...(ctx.root === resolve(opts.cwd) ? {} : { spawn: inProject(resolve(opts.cwd), ctx.root) }),
  });
  if (outcome.state !== 'finished' && outcome.state !== 'dry-run') opts.err(`lw lab run: lab/${slug} ${outcome.state}${outcome.runId === null ? '' : ` (run ${outcome.runId})`}`);
  return outcome.code;
}

export async function runStop(args: string[], opts: LabCommandOptions): Promise<number> {
  const { positionals } = parseCommandArgs({}, args);
  const [slug] = positionals;
  if (slug === undefined || positionals.length > 1) throw new UsageError('lw lab stop takes one slug');
  const id = await stopExperiment(labCtx(opts).root, slug);
  opts.out(`run ${id} of lab/${slug} stops at its next unit`);
  return 0;
}
