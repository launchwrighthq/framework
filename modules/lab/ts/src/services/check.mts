// `lw lab check`: the gate step of the lab. Each failure names the experiment folder, or the kit
// folder of a story, and the fix.
import { answerFailures } from './check-answers.mts';
import { dataLanguage, pageFailures, sizeFailures } from './check-files.mts';
import { linkFailures, metaFailures } from './check-meta.mts';
import type { CheckFailure, CheckNotice, CheckOptions, CheckReport } from './check-types.mts';
import { experimentDir, experimentFolders, experimentVariants, readMetaFile } from './folder.mts';
import { gitCli } from './git.mts';
import { labImportFailures } from './lab-imports.mts';
import { appConfigs, labConfig } from '../config.mts';
import { storyFailures } from './check-stories.mts';
import { type TypecheckTarget, typecheckFailures } from './typecheck.mts';

export type { CheckFailure, CheckNotice, CheckOptions, CheckReport } from './check-types.mts';

const DEFAULTS = labConfig.parse({});

interface FolderResult {
  failures: CheckFailure[];
  notices: CheckNotice[];
  typecheck: TypecheckTarget | null;
}

export async function checkLab(root: string, opts: CheckOptions = {}): Promise<CheckReport> {
  const slugs = await experimentFolders(root);
  const results = await Promise.all(slugs.map((slug) => checkFolder(root, slug, opts)));
  const targets = results.flatMap((r) => (r.typecheck ? [r.typecheck] : []));
  const failures = [
    ...results.flatMap((r) => r.failures),
    ...(slugs.length > 0 ? await sizeFailures(root, opts.git ?? gitCli, opts.maxFileBytes ?? DEFAULTS.maxFileBytes) : []),
    ...(targets.length > 0 ? await typecheckFailures(root, targets, opts.client ?? DEFAULTS.client, opts.runTsc) : []),
    ...(await labImportFailures(root)),
    ...(await storyFailures(root, appConfigs({ client: opts.client ?? DEFAULTS.client, apps: opts.apps ?? DEFAULTS.apps }))),
  ];
  return { failures: sortFailures(failures), notices: results.flatMap((r) => r.notices) };
}

function sortFailures(failures: CheckFailure[]): CheckFailure[] {
  return failures.sort((a, b) => a.slug.localeCompare(b.slug));
}

async function checkFolder(root: string, slug: string, opts: CheckOptions): Promise<FolderResult> {
  const dir = experimentDir(root, slug);
  const file = await readMetaFile(dir);
  const doc = file.raw !== null && typeof file.raw === 'object' ? (file.raw as Record<string, unknown>) : {};
  const failures = [...metaFailures(slug, file), ...(await pageFailures(dir, slug, doc))];
  const meta = file.meta;
  if (meta === null) return { failures: [...failures, ...(await answerFailures(dir, slug, null))], notices: [], typecheck: null };
  const ids = (await experimentVariants(dir, meta)).map((v) => v.id);
  failures.push(...(await linkFailures(root, slug, meta, opts)), ...(await answerFailures(dir, slug, ids)));
  const language = meta.type === 'data' ? await dataLanguage(dir) : null;
  if (language === 'mixed') {
    failures.push({ slug, message: 'variants/ mixes .mts and .py files', fix: 'Write every variant of one experiment in one language.' });
  }
  const notices: CheckNotice[] = [
    ...(meta.custom ? [{ slug, kind: 'custom' as const, reason: meta.custom.reason }] : []),
    ...(meta.extend ? [{ slug, kind: 'extend' as const, reason: meta.extend.reason }] : []),
  ];
  const checked = meta.status === 'open' && (meta.type === 'ui' || language === 'ts');
  return { failures, notices, typecheck: checked ? { slug, type: meta.type } : null };
}
