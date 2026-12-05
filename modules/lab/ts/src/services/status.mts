// The status changes of an experiment. The commands and the POST routes of the Lab app call these
// functions only. Each one rewrites `meta.json` in place; the folder never moves.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { experimentVariants, loadMeta, writeMetaFile } from './folder.mts';
import { gitCli, type LabGit } from './git.mts';
import type { LabMeta, Status } from './meta.mts';
import { TEXT_RE } from './names.mts';

export interface PickOptions {
  note?: string;
  /** Takes the shots of the experiment. It runs before the write, and a failure stops the pick. */
  takeShots?: (slug: string) => Promise<void>;
}

/** A version such as `1.4.0` or `v1.4.0`. Its tag is `v<version>`. */
const VERSION_RE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/** `open` or `picked` to `picked`. A new pick replaces the old pick and its note. */
export async function pick(root: string, slug: string, variants: string[], opts: PickOptions = {}): Promise<LabMeta> {
  const { dir, raw, meta } = await loadMeta(root, slug);
  refuseUnless(slug, meta.status, ['open', 'picked'], 'pick');
  const ids = (await experimentVariants(dir, meta)).map((v) => v.id);
  const chosen = [...new Set(variants)];
  if (chosen.length === 0) throw new LaunchwrightError('lab.pick.empty', `lab/${slug}: name one variant or more to pick. The variants are ${ids.join(', ')}.`, { context: { slug } });
  const unknown = chosen.filter((id) => !ids.includes(id));
  if (unknown.length > 0) {
    throw new LaunchwrightError('lab.pick.unknown', `lab/${slug} has no variant ${unknown.join(', ')}. The variants are ${ids.join(', ')}.`, { context: { slug, unknown, variants: ids } });
  }
  if (opts.takeShots) {
    try {
      await opts.takeShots(slug);
    } catch (cause) {
      throw new LaunchwrightError('lab.pick.shots', `lab/${slug}: the shots failed, so nothing was picked. Fix the frame, or pick with --no-shots.`, { cause, context: { slug } });
    }
  }
  const rest = { ...raw };
  delete rest.note;
  const note = opts.note?.trim();
  return writeMetaFile(dir, { ...rest, status: 'picked', picked: chosen, ...(note ? { note } : {}) });
}

/** `picked` to `shipped`. The experiment needs `spec`, and `ref` must name a commit or a version tag. */
export async function ship(root: string, slug: string, ref: string, opts: { git?: LabGit } = {}): Promise<LabMeta> {
  const { dir, raw, meta } = await loadMeta(root, slug);
  refuseUnless(slug, meta.status, ['picked'], 'ship');
  if (!meta.spec) {
    throw new LaunchwrightError('lab.ship.spec', `lab/${slug} has no spec. Add "spec" to meta.json with the spec that builds the pick, then ship.`, { context: { slug } });
  }
  const trimmed = ref.trim();
  if (!(await refResolves(root, trimmed, opts.git ?? gitCli))) {
    throw new LaunchwrightError('lab.ship.ref', `lab/${slug}: --ref "${ref}" names no commit and no version tag. Give the commit or the version where the pick landed.`, {
      context: { slug, ref },
    });
  }
  return writeMetaFile(dir, { ...raw, status: 'shipped', ref: trimmed });
}

/** `open` or `picked` to `dropped`, with the reason. */
export async function drop(root: string, slug: string, reason: string): Promise<LabMeta> {
  const { dir, raw, meta } = await loadMeta(root, slug);
  refuseUnless(slug, meta.status, ['open', 'picked'], 'drop');
  const text = reason.trim();
  if (!TEXT_RE.test(text)) throw new LaunchwrightError('lab.drop.reason', `lab/${slug}: give the reason to drop with --reason <text>.`, { context: { slug } });
  return writeMetaFile(dir, { ...raw, status: 'dropped', reason: text });
}

function refuseUnless(slug: string, status: Status, from: Status[], action: string): void {
  if (from.includes(status)) return;
  const final = status === 'shipped' || status === 'dropped';
  const fix = final ? `${status} is final. A new attempt is a new experiment: lw lab new <slug> --follows ${slug}.` : `Pick a variant first: lw lab pick ${slug} <variant>.`;
  throw new LaunchwrightError('lab.status.move', `lab/${slug} is ${status} and cannot ${action}. ${fix}`, { context: { slug, status, action } });
}

async function refResolves(root: string, ref: string, git: LabGit): Promise<boolean> {
  if (ref === '' || ref.startsWith('-')) return false;
  if (await git.resolves(root, ref)) return true;
  const version = VERSION_RE.exec(ref)?.[1];
  return version !== undefined && git.resolves(root, `v${version}`);
}
