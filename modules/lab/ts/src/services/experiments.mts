import { join } from 'node:path';
import { experimentFolders, experimentVariants, existingExperiment, issueText, LAB_DIR, namesIn, readJsonOrFault, readMetaFile } from './folder.mts';
import { gitCli, type LabGit } from './git.mts';
import { EXPERIMENT_TYPES, type ExperimentType, type LabMeta, type Status, STATUSES } from './meta.mts';
import { SLUG_RE } from './names.mts';
import { runRecord } from './run.mts';

/**
 * One row of the experiment list. A folder with a bad `meta.json` gives a row with `fault`; its
 * `type` and `status` are null when the file has no valid value for them.
 */
export interface ExperimentSummary {
  slug: string;
  title: string;
  type: ExperimentType | null;
  status: Status | null;
  question: string;
  variants: Array<{ id: string; name: string; caption?: string | undefined }>;
  picked?: string[] | undefined;
  note?: string | undefined;
  reason?: string | undefined;
  ref?: string | undefined;
  spec?: string | undefined;
  follows?: string | undefined;
  ask?: LabMeta['ask'] | undefined;
  custom?: LabMeta['custom'] | undefined;
  extend?: LabMeta['extend'] | undefined;
  /** The answer files: one per person and item. */
  answers: number;
  /** The USD of every run, summed. Null when the experiment has no run. */
  spentUsd: number | null;
  /** The UTC ISO time of the newest commit in the folder. Null when no commit holds it. */
  lastChange: string | null;
  fault?: string;
}

export interface ListOptions {
  git?: LabGit;
}

/** Every experiment in `lab/`: open first, then picked, shipped and dropped; the newest change first. */
export async function listExperiments(root: string, opts: ListOptions = {}): Promise<ExperimentSummary[]> {
  const git = opts.git ?? gitCli;
  const rows = await Promise.all((await experimentFolders(root)).map((slug) => summarize(root, slug, git)));
  return rows.sort(byListOrder);
}

/** One experiment. A bad slug or a missing folder throws; a bad `meta.json` gives `fault`. */
export async function readExperiment(root: string, slug: string, opts: ListOptions = {}): Promise<ExperimentSummary> {
  await existingExperiment(root, slug);
  return summarize(root, slug, opts.git ?? gitCli);
}

function byListOrder(a: ExperimentSummary, b: ExperimentSummary): number {
  const group = (s: ExperimentSummary): number => (s.status === null ? 0 : STATUSES.indexOf(s.status));
  if (group(a) !== group(b)) return group(a) - group(b);
  if (a.lastChange !== b.lastChange) {
    // A folder that no commit holds counts as changed now, so it comes first.
    if (a.lastChange === null) return -1;
    if (b.lastChange === null) return 1;
    return a.lastChange < b.lastChange ? 1 : -1;
  }
  return a.slug.localeCompare(b.slug);
}

async function summarize(root: string, slug: string, git: LabGit): Promise<ExperimentSummary> {
  const dir = join(root, LAB_DIR, slug);
  const [file, answers, spend, lastChange] = await Promise.all([readMetaFile(dir), countAnswers(dir), sumSpend(dir), git.lastChange(root, `${LAB_DIR}/${slug}`)]);
  const faults = [...(SLUG_RE.test(slug) ? [] : [`the folder name breaks the slug rule: lowercase words joined by "-"`]), ...file.issues.map(issueText), ...spend.faults];
  const base = { slug, answers, spentUsd: spend.usd, lastChange, ...(faults.length > 0 ? { fault: faults.join('; ') } : {}) };
  if (file.meta === null) return { ...base, ...rawFields(slug, file.raw) };
  const m = file.meta;
  return {
    ...base,
    title: m.title,
    type: m.type,
    status: m.status,
    question: m.question,
    variants: await experimentVariants(dir, m),
    ...pickFields(m),
  };
}

function pickFields(m: LabMeta): Partial<ExperimentSummary> {
  const out: Partial<ExperimentSummary> = {};
  for (const key of ['picked', 'note', 'reason', 'ref', 'spec', 'follows', 'ask', 'custom', 'extend'] as const) {
    if (m[key] !== undefined) Object.assign(out, { [key]: m[key] });
  }
  return out;
}

/** The fields of a row whose `meta.json` breaks the schema: each value that is valid on its own. */
function rawFields(slug: string, raw: unknown): Pick<ExperimentSummary, 'title' | 'type' | 'status' | 'question' | 'variants'> {
  const doc = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);
  return {
    title: text(doc.title) ?? slug,
    type: EXPERIMENT_TYPES.find((t) => t === doc.type) ?? null,
    status: STATUSES.find((s) => s === doc.status) ?? null,
    question: text(doc.question) ?? '',
    variants: [],
  };
}

async function countAnswers(dir: string): Promise<number> {
  const people = await namesIn(join(dir, 'answers'), 'dir');
  const counts = await Promise.all(people.map(async (person) => (await namesIn(join(dir, 'answers', person), 'file')).filter((f) => f.endsWith('.json')).length));
  return counts.reduce((a, b) => a + b, 0);
}

async function sumSpend(dir: string): Promise<{ usd: number | null; faults: string[] }> {
  const ids = (await namesIn(join(dir, 'runs'), 'dir')).sort();
  const faults: string[] = [];
  let usd: number | null = null;
  for (const id of ids) {
    const json = await readJsonOrFault(join(dir, 'runs', id, 'run.json'));
    if (json.fault !== undefined) {
      faults.push(`runs/${id}/run.json ${json.fault}`);
      continue;
    }
    if (json.value === null) continue;
    const parsed = runRecord.safeParse(json.value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      faults.push(`runs/${id}/run.json: ${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'breaks the run schema'}`);
      continue;
    }
    usd = (usd ?? 0) + parsed.data.result.totalUsd;
  }
  return { usd, faults };
}
