// The checks of one experiment's `meta.json`: the schema, the status fields, the slug of the folder
// and the links that `follows`, `spec` and `abtest` name.
import { join } from 'node:path';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { CheckFailure, CheckOptions } from './check-types.mts';
import { experimentDir, experimentVariants, type Issue, issueText, META_FILE, type MetaFile } from './folder.mts';
import { labSlug, type LabMeta } from './meta.mts';
import { specProblem } from './spec-dirs.mts';

/** The fix for one schema issue, by the field it names. */
function metaFix(slug: string, issue: Issue): string {
  const field = issue.path.split('.')[0] ?? '';
  if (issue.message === `${META_FILE} is missing`) return `Write lab/${slug}/${META_FILE} with title, type, status and question (lw lab new writes one).`;
  if (field === 'picked') return `Pick with lw lab pick ${slug} <variant...>, naming only ids of variants.`;
  if (field === 'ref') return `Ship with lw lab ship ${slug} --ref <commit or version>.`;
  if (field === 'reason') return `Drop with lw lab drop ${slug} --reason <text>.`;
  if (field === 'custom' || field === 'extend') return `Give ${field} a reason in ${META_FILE}: why no type view fits.`;
  if (issue.code === 'unrecognized_keys') return `Remove the field: ${META_FILE} takes only the fields of contracts/lab/meta.schema.json.`;
  return `Fix ${issue.path === '' ? META_FILE : issue.path} by contracts/lab/meta.schema.json.`;
}

export function metaFailures(slug: string, file: MetaFile): CheckFailure[] {
  const out: CheckFailure[] = [];
  const name = labSlug.safeParse(slug);
  if (!name.success) {
    out.push({
      slug,
      message: `the folder name breaks the slug rule: ${name.error.issues.map((i) => i.message).join('; ')}`,
      fix: 'Rename the folder to lowercase words joined by "-", 48 characters at most, with no date.',
    });
  }
  for (const issue of file.issues) out.push({ slug, message: issueText(issue), fix: metaFix(slug, issue) });
  return out;
}

/** The links of a valid `meta.json`, and a pick of a `ui` experiment that has no `variants`. */
export async function linkFailures(root: string, slug: string, meta: LabMeta, opts: CheckOptions): Promise<CheckFailure[]> {
  const out: CheckFailure[] = [];
  if (meta.follows !== undefined && (await pathKind(join(experimentDir(root, meta.follows), META_FILE))) !== 'file') {
    out.push({ slug, message: `follows names ${meta.follows}, which is no experiment in lab/`, fix: 'Set follows to the slug of the earlier round, or remove it.' });
  }
  const spec = meta.spec === undefined ? null : await specProblem(root, meta.spec);
  if (spec !== null) out.push({ slug, message: spec, fix: 'Point spec at an existing file in a spec folder, or remove it.' });
  if (meta.abtest !== undefined && opts.abtestNames !== undefined && !opts.abtestNames.includes(meta.abtest)) {
    out.push({ slug, message: `abtest names ${meta.abtest}, which is no test of abtests`, fix: 'Name a test of modules.abtests, or remove abtest.' });
  }
  if (!meta.variants && meta.picked) {
    const ids = (await experimentVariants(experimentDir(root, slug), meta)).map((v) => v.id);
    const unknown = meta.picked.filter((id) => !ids.includes(id));
    if (unknown.length > 0) {
      out.push({ slug, message: `picked names unknown variant ${unknown.join(', ')}`, fix: `Pick only the variants in variants/: ${ids.join(', ')}.` });
    }
  }
  return out;
}
