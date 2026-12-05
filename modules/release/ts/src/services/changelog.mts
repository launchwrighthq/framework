// `CHANGELOG.md`: the version sections, and the section that `lw release` writes.
import { SEMVER } from '@launchwrighthq/kernel';
import type { Commit } from './commits.mts';

export const CHANGELOG_FILE = 'CHANGELOG.md';

/** The text of a new changelog: a title and no section. */
export const NEW_CHANGELOG = '# Changelog\n';

const HEADING = /^## \[?v?([^\s\]]+)\]?(?:\s.*)?$/;

/** The version of a `## <version> ...` heading line, or null for another line. */
export function headingVersion(line: string): string | null {
  const version = HEADING.exec(line)?.[1];
  return version !== undefined && SEMVER.test(version) ? version : null;
}

/** The version of the first version section, or null when the changelog has none. */
export function topVersion(text: string): string | null {
  for (const line of text.split('\n')) {
    const version = headingVersion(line);
    if (version !== null) return version;
  }
  return null;
}

/** The groups of a section, in order. A breaking commit goes to the first group only. */
const GROUPS: Array<{ title: string; takes: (c: Commit) => boolean }> = [
  { title: 'Breaking changes', takes: (c) => c.breaking },
  { title: 'Features', takes: (c) => c.type === 'feat' },
  { title: 'Fixes', takes: (c) => c.type === 'fix' },
  { title: 'Other changes', takes: () => true },
];

/** Commit types that stay out of the changelog, unless the commit is breaking. */
export const HIDDEN_TYPES = new Set(['chore', 'docs', 'test', 'ci', 'build', 'style']);

/** The body of a section in which no commit gets a line. The release notes of a tag need a body. */
export const NO_LISTED_CHANGE = 'No feature, fix or breaking change.\n\n';

/** True when the commit gets a changelog line. */
export function listed(commit: Commit): boolean {
  return commit.breaking || commit.type === null || !HIDDEN_TYPES.has(commit.type);
}

/** One changelog line: the subject without its type, the scope first, then the short sha. */
export function changelogLine(commit: Commit, withScope = true): string {
  const scope = withScope && commit.scope !== null ? `${commit.scope}: ` : '';
  return `- ${scope}${commit.description} (${commit.sha.slice(0, 7)})`;
}

/** The `### <group>` blocks of the commits, each followed by an empty line. An empty group stays out. */
export function groupBlocks(commits: Commit[], withScope = true): string {
  const left = commits.filter(listed);
  let out = '';
  for (const group of GROUPS) {
    const mine = left.filter((c) => group.takes(c));
    if (mine.length === 0) continue;
    for (const c of mine) left.splice(left.indexOf(c), 1);
    out += `### ${group.title}\n${mine.map((c) => changelogLine(c, withScope)).join('\n')}\n\n`;
  }
  return out;
}

/** The `## <version> (<date>)` heading. `date` is `YYYY-MM-DD`. */
export function sectionHeading(version: string, date: string): string {
  return `## ${version} (${date})`;
}

/**
 * `text` with `section` (heading line first) as its top version section, before the first `## `
 * heading. A top section of the same version that is not released yet (`## 0.2.0 (not released)`)
 * takes the new heading, and the new body goes at its end. A null `text` gives a new changelog.
 */
export function insertSection(text: string | null, section: string): string {
  const base = text ?? NEW_CHANGELOG;
  const lines = base.split('\n');
  const [heading, ...body] = section.replace(/\n+$/, '').split('\n');
  const first = lines.findIndex((l) => l.startsWith('## '));
  if (first === -1) return `${base.replace(/\n*$/, '')}\n\n${section.replace(/\n*$/, '')}\n`;
  const top = lines[first] as string;
  if (headingVersion(top) === headingVersion(heading ?? '') && /not released/i.test(top)) {
    const nextAt = lines.findIndex((l, i) => i > first && l.startsWith('## '));
    const end = nextAt === -1 ? lines.length : nextAt;
    const own = lines.slice(first + 1, end).join('\n').replace(/\n+$/, '');
    const added = body.join('\n').replace(/^\n+/, '');
    const merged = [heading, `${own}${added === '' ? '' : `\n\n${added}`}`, ''].join('\n');
    return [...lines.slice(0, first), merged, ...lines.slice(end)].join('\n');
  }
  return [...lines.slice(0, first), `${section.replace(/\n*$/, '')}\n`, ...lines.slice(first)].join('\n');
}
