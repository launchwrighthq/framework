// Hashes guide sources, reports stale pages and marks a page synced.
import { createHash } from 'node:crypto';
import { matchesGlob } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readGuidePages, writeSynced, type GuidePage } from './frontmatter.mts';
import { releaseCopies, sourceBytes } from './source-bytes.mts';

export interface StaleEntry {
  page: string;
  commit: string;
  changed: string[];
  emptyGlobs: string[];
}

export interface StaleReport {
  stale: StaleEntry[];
  uncovered: string[];
  unmarked: string[];
}

export type ChangedSince = (commit: string, paths: string[]) => string[];

const byCodePoint = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** The folders of a glob before its first segment with a glob character or a dot segment. */
function literalHead(glob: string): string {
  const parts = glob.split('/');
  const magic = parts.findIndex((part) => /[*?[\]{}()!+@\\]/.test(part) || part === '.' || part === '..');
  return magic === -1 ? glob : parts.slice(0, magic).map((part) => `${part}/`).join('');
}

// matchesGlob compiles the glob on each call. The literal head drops almost every file first, so
// the check does not make one call per glob and per file of the tree.
function globMatches(files: string[], glob: string): string[] {
  const head = literalHead(glob);
  return files.filter((file) => file.startsWith(head) && matchesGlob(file, glob));
}

type Copies = ReturnType<typeof releaseCopies>;

export function sourceHash(
  root: string,
  files: string[],
  globs: string[],
  copies: Copies = releaseCopies(root),
): { hash: string; matched: string[]; empty: string[] } {
  const byGlob = globs.map((glob) => globMatches(files, glob));
  const matched = [...new Set(byGlob.flat())].sort(byCodePoint);
  const empty = globs.filter((_, i) => byGlob[i]?.length === 0);
  const hash = createHash('sha256');
  for (const path of matched) hash.update(`${path}\0`).update(sourceBytes(root, path, copies)).update('\0');
  return { hash: `sha256:${hash.digest('hex')}`, matched, empty };
}

function staleEntry(root: string, files: string[], copies: Copies, page: GuidePage, changedSince?: ChangedSince): StaleEntry | null {
  if (page.synced === null) return null;
  const { hash, matched, empty } = sourceHash(root, files, page.sources, copies);
  if (hash === page.synced.hash && empty.length === 0) return null;
  const narrowed = changedSince?.(page.synced.commit, matched) ?? [];
  return { page: page.path, commit: page.synced.commit, changed: narrowed.length > 0 ? narrowed : matched, emptyGlobs: empty };
}

export function staleReport(root: string, files: string[], modules: string[], changedSince?: ChangedSince): StaleReport {
  const pages = readGuidePages(root, files);
  const tracked = pages.filter((page) => page.sources.length > 0);
  const copies = releaseCopies(root);
  const stale = tracked.flatMap((page) => staleEntry(root, files, copies, page, changedSince) ?? []);
  const covers = (module: string): boolean => tracked.some((page) => page.sources.some((s) => s.startsWith(`modules/${module}/`)));
  return {
    stale,
    uncovered: modules.filter((module) => !covers(module)),
    unmarked: tracked.filter((page) => page.synced === null).map((page) => page.path),
  };
}

export function formatStale(report: StaleReport): string[] {
  const lines = report.stale.flatMap((entry) => {
    const globs = entry.emptyGlobs.map((glob) => ` glob ${glob} matches no file`).join('');
    return [`stale ${entry.page} (${entry.changed.length} files changed since ${entry.commit})${globs}`, ...entry.changed.map((p) => `  ${p}`)];
  });
  return [...lines, ...report.uncovered.map((m) => `uncovered ${m}`), ...report.unmarked.map((p) => `unmarked ${p}`)];
}

export function markPage(root: string, files: string[], page: string, commit: string): void {
  const guide = readGuidePages(root, files).find((candidate) => candidate.path === page);
  if (guide === undefined) throw new LaunchwrightError('docs.mark', `docs.mark: ${page} is not a guide page`);
  writeSynced(root, page, { commit, hash: sourceHash(root, files, guide.sources).hash });
}
