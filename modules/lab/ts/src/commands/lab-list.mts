// `lw lab list`, `lw lab new` and `lw lab check`: the commands that read or write `lab/` without
// a server or a run.
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { checkLab } from '../services/check.mts';
import { type ExperimentSummary, listExperiments } from '../services/experiments.mts';
import { EXPERIMENT_TYPES, type ExperimentType, STATUSES } from '../services/meta.mts';
import { newExperiment } from '../services/starters.mts';
import { type LabCommandOptions, labCtx } from './lab-context.mts';

function oneOf<T extends string>(flag: string, value: string | undefined, allowed: readonly T[]): T | undefined {
  if (value === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(value)) throw new UsageError(`--${flag} ${value} is not one of ${allowed.join(', ')}`);
  return value as T;
}

/** One line of the list: status, type, slug, title, then the badges, the answers and the USD. */
export function listLine(e: ExperimentSummary): string {
  const marks = [
    e.custom ? '[custom]' : '',
    e.extend ? '[extended]' : '',
    e.answers > 0 ? `${e.answers} answers` : '',
    e.spentUsd === null ? '' : `USD ${e.spentUsd.toFixed(4)}`,
    e.fault ? `fault: ${e.fault}` : '',
  ].filter((m) => m !== '');
  return [(e.status ?? '-').padEnd(8), (e.type ?? '-').padEnd(7), e.slug.padEnd(28), e.title, ...marks].join(' ').trimEnd();
}

export async function runList(args: string[], opts: LabCommandOptions): Promise<number> {
  const { values, switches, positionals } = parseCommandArgs({ values: ['type', 'status'], switches: ['json'] }, args);
  if (positionals.length > 0) throw new UsageError(`lw lab list takes no argument, not ${positionals.join(' ')}`);
  const type = oneOf('type', values.type, EXPERIMENT_TYPES);
  const status = oneOf('status', values.status, STATUSES);
  const ctx = labCtx(opts);
  const rows = (await listExperiments(ctx.root)).filter((e) => (type === undefined || e.type === type) && (status === undefined || e.status === status));
  if (switches.has('json')) {
    opts.out(JSON.stringify(rows, null, 2));
    return 0;
  }
  for (const row of rows) opts.out(listLine(row));
  opts.out(`lab list: ${rows.length} experiments`);
  return 0;
}

export async function runNew(args: string[], opts: LabCommandOptions): Promise<number> {
  const { values, positionals } = parseCommandArgs({ values: ['type', 'spec', 'follows'] }, args);
  const [slug] = positionals;
  if (slug === undefined || positionals.length > 1) throw new UsageError('lw lab new takes one slug');
  const type = oneOf('type', values.type, EXPERIMENT_TYPES) as ExperimentType | undefined;
  if (type === undefined) throw new UsageError(`lw lab new needs --type ${EXPERIMENT_TYPES.join('|')}`);
  const ctx = labCtx(opts);
  const { files } = await newExperiment(ctx.root, slug, {
    type,
    ...(values.spec === undefined ? {} : { spec: values.spec }),
    ...(values.follows === undefined ? {} : { follows: values.follows }),
  });
  for (const file of files) opts.out(`wrote ${file}`);
  opts.out(`next: write the variants in lab/${slug}/, then run lw lab check and lw lab open ${slug}`);
  return 0;
}

export async function runCheck(args: string[], opts: LabCommandOptions): Promise<number> {
  const { positionals } = parseCommandArgs({}, args);
  if (positionals.length > 0) throw new UsageError(`lw lab check takes no argument, not ${positionals.join(' ')}`);
  const ctx = labCtx(opts);
  const report = await checkLab(ctx.root, {
    maxFileBytes: ctx.cfg.maxFileBytes,
    client: ctx.cfg.client,
    apps: ctx.cfg.apps,
    ...(opts.abtestNames === undefined ? {} : { abtestNames: opts.abtestNames }),
  });
  const folder = (slug: string): string => (slug === '' ? 'lab/' : `lab/${slug}`);
  for (const f of report.failures) opts.out(`${folder(f.slug)}: ${f.message.replace(/\.$/, '')}. Fix: ${f.fix}`);
  for (const n of report.notices) opts.out(`notice ${folder(n.slug)}: ${n.kind === 'custom' ? 'custom page' : 'extension'}: ${n.reason}`);
  opts.out(`lab check: ${report.failures.length} failures, ${report.notices.length} notices`);
  return report.failures.length === 0 ? 0 : 1;
}
