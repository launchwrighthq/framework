import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { experimentDir, KIT_DIR, LAB_DIR, META_FILE, writeMetaFile } from './folder.mts';
import { EXPERIMENT_TYPES, type ExperimentType, labSlug, type LabMeta } from './meta.mts';
import { SLUG_MAX, SLUG_RE } from './names.mts';
import { specProblem } from './spec-dirs.mts';
import { starterFor } from './starter-files.mts';

export interface NewExperimentOptions {
  type: ExperimentType;
  /** The spec that uses the experiment, as a repository path. It must exist. */
  spec?: string;
  /** The slug of the earlier round. It must exist. */
  follows?: string;
}

/** Writes `lab/<slug>/` with `meta.json` and the starter files of its type. Gives the paths written. */
export async function newExperiment(root: string, slug: string, opts: NewExperimentOptions): Promise<{ meta: LabMeta; files: string[] }> {
  await refuseBadInput(root, slug, opts);
  const starter = starterFor(opts.type);
  const doc: Record<string, unknown> = {
    title: titleOf(slug),
    type: opts.type,
    status: 'open',
    question: starter.question,
    ...starter.meta,
    ...(opts.spec ? { spec: opts.spec } : {}),
    ...(opts.follows ? { follows: opts.follows } : {}),
  };
  const dir = experimentDir(root, slug);
  await mkdir(join(root, LAB_DIR), { recursive: true });
  await mkdir(dir);
  const meta = await writeMetaFile(dir, doc);
  for (const [path, text] of Object.entries(starter.files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text, { flag: 'wx' });
  }
  return { meta, files: [META_FILE, ...Object.keys(starter.files)].map((path) => `${LAB_DIR}/${slug}/${path}`) };
}

async function refuseBadInput(root: string, slug: string, opts: NewExperimentOptions): Promise<void> {
  const parsed = labSlug.safeParse(slug);
  if (!parsed.success) {
    const why = parsed.error.issues.map((i) => i.message).join('; ');
    throw new LaunchwrightError('lab.slug.invalid', `"${slug}" breaks the slug rule: lowercase words joined by "-", ${SLUG_MAX} characters at most, and no date (${why}).`, {
      context: { slug },
    });
  }
  if (slug === KIT_DIR) {
    throw new LaunchwrightError('lab.slug.reserved', `lab/${KIT_DIR}/ holds the project stories of the Kit section. Pick another slug.`, { context: { slug } });
  }
  if (!EXPERIMENT_TYPES.includes(opts.type)) {
    throw new LaunchwrightError('lab.type.invalid', `"${String(opts.type)}" is not a type. Use ${EXPERIMENT_TYPES.join(', ')}.`, { context: { type: opts.type } });
  }
  if ((await pathKind(experimentDir(root, slug))) !== 'missing') {
    const next = await nextFreeSlug(root, slug);
    throw new LaunchwrightError('lab.slug.taken', `lab/${slug} exists. A second round is a new experiment: lw lab new ${next} --type ${opts.type} --follows ${slug}.`, {
      context: { slug, proposal: next },
    });
  }
  if (opts.follows !== undefined && (!SLUG_RE.test(opts.follows) || (await pathKind(join(experimentDir(root, opts.follows), META_FILE))) !== 'file')) {
    throw new LaunchwrightError('lab.follows.missing', `--follows ${opts.follows} names no experiment: lab/${opts.follows}/${META_FILE} does not exist.`, {
      context: { follows: opts.follows },
    });
  }
  const problem = opts.spec === undefined ? null : await specProblem(root, opts.spec);
  if (problem !== null) throw new LaunchwrightError('lab.spec.missing', `--spec: ${problem}.`, { context: { spec: opts.spec } });
}

/** `<slug>-2`, or the next free number after the one that `slug` ends in. */
export async function nextFreeSlug(root: string, slug: string): Promise<string> {
  const base = slug.replace(/-\d+$/, '');
  for (let n = 2; ; n += 1) {
    const candidate = `${base.slice(0, SLUG_MAX - String(n).length - 1)}-${n}`;
    if ((await pathKind(experimentDir(root, candidate))) === 'missing') return candidate;
  }
}

function titleOf(slug: string): string {
  const words = slug.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
