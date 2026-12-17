// `lw assets status`, `push` and `pull` of a mirror set: the store holds the newest copy under the
// repository path, and a change on the other side since the last sync is a conflict.
import { mkdir, rename, rm, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { readText } from '@launchwrighthq/storage';
import { PART_SUFFIX, linkStaysInside } from './discover.mts';
import { textDigest } from './hash.mts';
import { actionOf, type MirrorAction, type MirrorCommand, remoteFacts } from './mirror-plan.mts';
import { type MirrorRow, type ScanInput, scanMirror } from './mirror-scan.mts';
import { files, formatBytes, pathLine, type SetReport } from './report.mts';
import { symlinkOnPath, symlinkReason } from './targets.mts';
import { eachLimited, MAX_TRANSFERS, downloadTo, uploadBody } from './transfer.mts';

export interface MirrorRun extends ScanInput {
  apply: boolean;
  force: boolean;
}

const STATUS_WORDS: Record<string, string> = {
  'only-local': 'new local',
  'only-store': 'new store',
  'local-changed': 'changed local',
  'store-changed': 'changed store',
  conflict: 'conflict',
};

const CONFLICT_REASON: Record<string, string> = {
  'local-changed': 'the local file changed since the last sync',
  'store-changed': 'the store object changed since the last sync',
  conflict: 'both sides changed, or the bytes differ and no sync record exists',
};

/** `lw assets status` of a mirror set: one line per path that differs, and the counts both ways. */
export async function mirrorStatus(name: string, globs: readonly string[], run: MirrorRun): Promise<SetReport> {
  const scan = await scanMirror(globs, run);
  const lines: string[] = [];
  const count: Record<string, { n: number; bytes: number }> = {};
  for (const row of scan.rows) {
    const bytes = row.local?.digest.size ?? row.remote?.size ?? 0;
    const entry = (count[row.status] ??= { n: 0, bytes: 0 });
    entry.n += 1;
    entry.bytes += bytes;
    if (row.status !== 'same') lines.push(pathLine(STATUS_WORDS[row.status] as string, row.path, formatBytes(bytes)));
  }
  lines.push(...scan.skipped.map((s) => pathLine('skipped', s.path, s.reason)), ...[...scan.refused, ...scan.secrets].map((s) => pathLine('refused', s.path, s.reason)));
  const part = (status: string, word: string): string => `${count[status]?.n ?? 0} ${word} (${formatBytes(count[status]?.bytes ?? 0)})`;
  const summary = [part('only-local', 'new local'), part('only-store', 'new in store'), part('local-changed', 'changed local'), part('store-changed', 'changed in store'), part('same', 'same'), part('conflict', 'in conflict')].join(', ');
  return { set: name, lines, summary, moves: 0, bytes: 0, problems: 0 };
}

interface Planned {
  row: MirrorRow;
  action: MirrorAction;
  overwrite: boolean;
}

function planLines(planned: readonly Planned[]): string[] {
  const out: string[] = [];
  for (const { row, action, overwrite } of planned) {
    const size = formatBytes(action === 'download' ? (row.remote?.size ?? 0) : (row.local?.digest.size ?? 0));
    if (action === 'upload' || action === 'download') out.push(pathLine(overwrite ? 'overwrite' : action, row.path, overwrite ? `${action}, ${size}` : size));
    else if (action === 'conflict') out.push(pathLine('conflict', row.path, CONFLICT_REASON[row.status]));
    else if (action === 'keep') out.push(pathLine('kept', row.path, 'only in the store'));
  }
  return out;
}

/** The downloads that would write through a symlink below their set folder, each with that symlink. */
async function linkBlocked(run: MirrorRun, planned: readonly Planned[]): Promise<Map<Planned, string>> {
  const out = new Map<Planned, string>();
  for (const p of planned) {
    if (p.action !== 'download') continue;
    const link = await symlinkOnPath(run.repo, p.row.folder, p.row.path, { lastMayLink: p.row.link });
    if (link !== undefined) out.set(p, link);
  }
  return out;
}

/** `lw assets push` or `pull` of a mirror set. Without `apply` it moves nothing and writes no state. */
export async function mirrorTransfer(name: string, globs: readonly string[], command: MirrorCommand, run: MirrorRun): Promise<SetReport> {
  const scan = await scanMirror(globs, run);
  const planned = scan.rows.map((row) => ({ row, ...actionOf(command, row.status, { force: run.force }) }));
  const blocked = await linkBlocked(run, planned);
  const moving = planned.filter((p) => (p.action === 'upload' || p.action === 'download') && !blocked.has(p));
  const conflicts = planned.filter((p) => p.action === 'conflict').length;
  const lines = [...planLines(planned.filter((p) => !blocked.has(p))), ...scan.skipped.map((s) => pathLine('skipped', s.path, s.reason))];
  const refused = [...(command === 'pull' ? scan.refused : scan.secrets), ...[...blocked].map(([p, link]) => ({ path: p.row.path, reason: symlinkReason(link) }))];
  lines.push(...refused.map((s) => pathLine('refused', s.path, s.reason)));
  const sizeOf = (p: Planned): number => (p.action === 'download' ? (p.row.remote?.size ?? 0) : (p.row.local?.digest.size ?? 0));
  if (!run.apply) {
    const bytes = moving.reduce((n, p) => n + sizeOf(p), 0);
    const summary = `${files(moving.length)} to ${command === 'push' ? 'upload' : 'download'} (${formatBytes(bytes)}), ${conflicts} in conflict`;
    return { set: name, lines, summary, moves: moving.length, bytes, problems: conflicts + refused.length };
  }
  const failures = await eachLimited(moving, MAX_TRANSFERS, (p) => (p.action === 'upload' ? upload(run, p.row) : download(run, p.row)));
  for (const p of planned.filter((x) => x.action === 'none' && x.row.status === 'same')) recordSame(run, p.row);
  lines.push(...failures.map((f) => pathLine('failed', f.item.row.path, messageOf(f.error))));
  const done = moving.filter((p) => !failures.some((f) => f.item === p));
  const bytes = done.reduce((n, p) => n + sizeOf(p), 0);
  const summary = `${files(done.length)} ${command === 'push' ? 'uploaded' : 'downloaded'} (${formatBytes(bytes)}), ${conflicts} in conflict, ${failures.length} failed`;
  return { set: name, lines, summary, moves: done.length, bytes, problems: conflicts + refused.length + failures.length };
}

/** A key with the same bytes on both sides and no record gets one, so a later change shows. */
function recordSame(run: MirrorRun, row: MirrorRow): void {
  if (row.record !== undefined || row.local === undefined || row.remote === undefined) return;
  run.state.set(run.store.name, row.key, { sha256: row.local.digest.sha256, version: row.remote.version });
}

async function upload(run: MirrorRun, row: MirrorRow): Promise<void> {
  const local = row.local;
  if (local === undefined) throw new LaunchwrightError('assets.upload', `${row.path} has no local file`, { context: { path: row.path } });
  const body = local.entry.kind === 'file' ? { file: local.entry.abs } : { text: local.entry.target };
  await uploadBody(run.store, row.key, body, local.digest.sha256);
  const info = await run.store.driver.head(row.key);
  if (info === null) throw new LaunchwrightError('assets.upload', `the store does not list ${row.key} after the upload`, { context: { key: row.key } });
  run.state.set(run.store.name, row.key, { sha256: local.digest.sha256, version: remoteFacts(info, run.store).version });
}

async function download(run: MirrorRun, row: MirrorRow): Promise<void> {
  const remote = row.remote;
  if (remote === undefined) throw new LaunchwrightError('assets.download', `the store holds no ${row.key}`, { context: { key: row.key } });
  const target = join(run.repo, row.path);
  const sha256 = row.link ? await placeLink(run, row, target) : (await downloadTo(run.store.driver, row.key, target, remote.sha256)).sha256;
  run.state.set(run.store.name, row.key, { sha256, version: remote.version });
}

/** Makes the symlink that the object `<link>.symlink` carries. A target that leaves the set folder is refused. */
async function placeLink(run: MirrorRun, row: MirrorRow, target: string): Promise<string> {
  const text = await readText(await run.store.driver.get(row.key));
  if (text === null) throw new LaunchwrightError('assets.blob.missing', `the store has no object ${row.key}`, { context: { key: row.key } });
  if (!linkStaysInside(row.folder, row.path, text)) {
    throw new LaunchwrightError('assets.link.outside', `${row.key} points to ${text}, which leaves the set folder ${row.folder}`, { context: { key: row.key } });
  }
  const sha256 = textDigest(text).sha256;
  if (row.remote?.sha256 !== undefined && row.remote.sha256 !== sha256) {
    throw new LaunchwrightError('assets.hash', `${row.key} has the sha256 ${sha256}, not ${row.remote.sha256}`, { context: { key: row.key } });
  }
  const part = `${target}${PART_SUFFIX}`;
  await mkdir(dirname(target), { recursive: true });
  await rm(part, { force: true });
  await symlink(text, part);
  await rename(part, target);
  return sha256;
}
