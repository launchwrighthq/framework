// The changelog files of a release, by layout. `project`: one root `CHANGELOG.md`. `framework`
// a commit whose scope names `modules/<scope>/` goes to that module's
// changelog, and the root section holds the other commits and a table of the changed modules. A
// comma scope (`feat(audit,storage)`) goes to the changelog of each module it names.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHANGELOG_FILE, NO_LISTED_CHANGE, groupBlocks, insertSection, listed, sectionHeading } from './changelog.mts';
import type { Commit } from './commits.mts';

export type ReleaseLayout = 'project' | 'framework';

export interface ChangelogWrite {
  /** The path relative to the root. */
  file: string;
  /** The whole new text of the file. */
  text: string;
}

export interface ReleaseNotes {
  /** The section of the root changelog, heading first. */
  section: string;
  writes: ChangelogWrite[];
}

function readOrNull(root: string, file: string): string | null {
  const path = join(root, file);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

/**
 * The modules of a commit in the framework layout: each part of a comma scope that names
 * `modules/<part>/`. `rest` is true when the commit also goes to the root section: no scope, or a
 * part that names no module.
 */
function modulesOf(root: string, commit: Commit): { modules: string[]; rest: boolean } {
  if (commit.scope === null) return { modules: [], rest: true };
  const parts = commit.scope.split(',').map((p) => p.trim());
  const modules = parts.filter((p) => /^[a-z0-9-]+$/.test(p) && existsSync(join(root, 'modules', p)));
  return { modules: [...new Set(modules)], rest: modules.length < parts.length };
}

function moduleTable(version: string, modules: string[]): string {
  if (modules.length === 0) return '';
  const rows = modules.map((m) => `| \`${m}\` | ${version} | [${CHANGELOG_FILE}](modules/${m}/${CHANGELOG_FILE}) |`);
  return ['| Module | Version | Changelog |', '|---|---|---|', ...rows, ''].join('\n');
}

/** The changelog section and the changelog files of a release of `version` on `date` (`YYYY-MM-DD`). */
export function releaseNotes(root: string, layout: ReleaseLayout, version: string, date: string, commits: Commit[]): ReleaseNotes {
  const heading = `${sectionHeading(version, date)}\n\n`;
  if (layout === 'project') {
    const section = `${heading}${groupBlocks(commits) || NO_LISTED_CHANGE}`;
    return { section, writes: [{ file: CHANGELOG_FILE, text: insertSection(readOrNull(root, CHANGELOG_FILE), section) }] };
  }
  const byModule = new Map<string, Commit[]>();
  const rest: Commit[] = [];
  for (const c of commits) {
    const target = modulesOf(root, c);
    if (target.rest) rest.push(c);
    for (const m of target.modules) byModule.set(m, [...(byModule.get(m) ?? []), c]);
  }
  const changed = [...byModule.keys()].filter((m) => byModule.get(m)?.some(listed)).sort();
  const writes: ChangelogWrite[] = changed.map((m) => {
    const file = `modules/${m}/${CHANGELOG_FILE}`;
    const own = readOrNull(root, file) ?? `# Changelog of \`${m}\`\n`;
    return { file, text: insertSection(own, `${heading}${groupBlocks(byModule.get(m) ?? [], false)}`) };
  });
  const section = `${heading}${`${groupBlocks(rest)}${moduleTable(version, changed)}` || NO_LISTED_CHANGE}`;
  writes.unshift({ file: CHANGELOG_FILE, text: insertSection(readOrNull(root, CHANGELOG_FILE), section) });
  return { section, writes };
}
