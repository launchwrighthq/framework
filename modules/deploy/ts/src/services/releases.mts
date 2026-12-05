import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type ApplyResult, DIGEST_PATTERN, type Release } from '../drivers/target/contract.mts';
import { deployFolder } from './deploy-folder.mts';

const record = z.object({
  id: z.string(),
  image: z.string(),
  digest: z.string().regex(DIGEST_PATTERN),
  /** The product version and the commit of the build. A record written before they existed has null. */
  version: z.string().nullable().default(null),
  commit: z.string().nullable().default(null),
  at: z.string(),
  status: z.enum(['applied', 'stopped']),
  rollback: z.boolean().default(false),
  /** The image of each app of a release with apps, by app name. */
  apps: z.record(z.string(), z.object({ image: z.string(), digest: z.string().regex(DIGEST_PATTERN) })).optional(),
  /** The digest of the rendered release env. A record written before the env digest existed has none. Never a value. */
  envDigest: z.string().regex(DIGEST_PATTERN).optional(),
});
export type ReleaseRecord = z.infer<typeof record>;

/**
 * The release log of a target, one line per apply or rollback: `releases/<target>.jsonl` in the
 * folder of the targets file `file` (`deploy.file`), so `deploy/releases/` by default.
 */
export function releaseLog(root: string, target: string, file?: string): string {
  return join(deployFolder(root, file), 'releases', `${target}.jsonl`);
}

/** Appends one record. It holds the id, the image, the digest, the version, the commit and the env digest, never an env value. */
export async function recordRelease(root: string, target: string, release: Release, result: ApplyResult, opts: { rollback?: boolean; now?: Date; file?: string; envDigest?: string } = {}): Promise<ReleaseRecord> {
  const rec: ReleaseRecord = {
    id: release.id,
    image: release.image,
    digest: release.digest,
    version: release.version ?? null,
    commit: release.commit ?? null,
    at: (opts.now ?? systemClock.date()).toISOString(),
    status: result.status,
    rollback: opts.rollback ?? false,
    ...(release.apps ? { apps: Object.fromEntries(Object.entries(release.apps).map(([app, p]) => [app, { image: p.image, digest: p.digest }])) } : {}),
    ...(opts.envDigest ? { envDigest: opts.envDigest } : {}),
  };
  const path = releaseLog(root, target, opts.file);
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(rec)}\n`);
  return rec;
}

/** Every record of a target, oldest first. A missing log is an empty list. */
export async function readReleases(root: string, target: string, file?: string): Promise<ReleaseRecord[]> {
  const path = releaseLog(root, target, file);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('deploy.releases.read', `cannot read ${path}`, { cause, context: { file: path } });
  }
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return record.parse(JSON.parse(l));
      } catch (cause) {
        throw new LaunchwrightError('deploy.releases.read', `${path} line ${i + 1} is not a release record`, { cause, context: { file: path, line: i + 1 } });
      }
    });
}

/**
 * The release to roll back to: the record with id `to`, or else the last applied release before
 * the current one (the last applied record). Throws `deploy.releases.none` when there is none.
 */
export function rollbackTarget(records: ReleaseRecord[], to?: string): ReleaseRecord {
  const applied = records.filter((r) => r.status === 'applied');
  if (to !== undefined) {
    const found = applied.findLast((r) => r.id === to);
    if (!found) throw new LaunchwrightError('deploy.releases.none', `no applied release ${to} in the release log`, { context: { to } });
    return found;
  }
  const current = applied.at(-1);
  const before = current ? applied.findLast((r) => r.id !== current.id) : undefined;
  if (!before) throw new LaunchwrightError('deploy.releases.none', 'the release log has no earlier applied release', { context: {} });
  return before;
}
