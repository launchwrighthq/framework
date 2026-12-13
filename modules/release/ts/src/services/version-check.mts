// The version check of `lw check`: `VERSION`, its copies, the top changelog
// section and the tag `v<VERSION>`.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { checkoutCommit, LaunchwrightError, readVersionFile, VERSION_FILE } from '@launchwrighthq/kernel';
import { CHANGELOG_FILE, topVersion } from './changelog.mts';
import { findCopies, sourceCopies, type VersionCopy } from './copies.mts';
import { commitOf, gitRun, workTreeRoot } from './git.mts';

export type VersionCode = 'release.version.file' | 'release.version.copy' | 'release.version.changelog' | 'release.version.tag';

export interface VersionFinding {
  code: VersionCode;
  /** The path relative to the project root. */
  file: string;
  message: string;
  context: Record<string, unknown>;
}

export interface VersionReport {
  /** The version of `VERSION`, or null when the file fails. */
  version: string | null;
  copies: VersionCopy[];
  findings: VersionFinding[];
}

export interface VersionCheckOptions {
  /** The workspace patterns of the copies. Default: the npm, pnpm and uv workspace files. */
  patterns?: string[];
  /** Which version fields hold `VERSION`. The others stay out of the check and the release. Default: every one. */
  isCopy?: (copy: VersionCopy) => boolean;
  /** Source files, relative to the root, that hold the version in a line such as `VERSION = "1.2.3"`. Default: none. */
  sources?: readonly string[];
}

/** The version of `VERSION`, or the finding when the file is missing or bad. */
function fileFinding(root: string): { version: string } | VersionFinding {
  try {
    return { version: readVersionFile(root) };
  } catch (err) {
    if (!(err instanceof LaunchwrightError) || err.code !== 'release.version.file') throw err;
    return { code: 'release.version.file', file: VERSION_FILE, message: err.message.replace(`${join(root, VERSION_FILE)}`, VERSION_FILE), context: { ...err.context, file: VERSION_FILE } };
  }
}

function changelogFinding(root: string, version: string): VersionFinding | null {
  const path = join(root, CHANGELOG_FILE);
  if (!existsSync(path)) return null;
  const top = topVersion(readFileSync(path, 'utf8'));
  if (top === null || top === version) return null;
  return {
    code: 'release.version.changelog',
    file: CHANGELOG_FILE,
    message: `the top version section is ${top}; VERSION holds ${version}`,
    context: { changelog: top, version },
  };
}

/**
 * The finding when tag `v<version>` points at a commit whose `VERSION` differs. Only a project at
 * the top of its work tree owns the tags: a project inside another repository sees that repository's tags.
 * A tag commit with no `VERSION` predates the file, as after the upgrade codemod, so it passes.
 */
function tagFinding(root: string, version: string): VersionFinding | null {
  if (checkoutCommit(root) === null) return null;
  const top = workTreeRoot(root);
  if (top === null || realpathSync(top) !== realpathSync(root)) return null;
  const tag = `v${version}`;
  const commit = commitOf(root, `refs/tags/${tag}`);
  if (commit === null) return null;
  const shown = gitRun(root, ['show', `${commit}:${VERSION_FILE}`]);
  if (shown.status !== 0) return null;
  const tagged = shown.stdout.trim();
  if (tagged === version) return null;
  return {
    code: 'release.version.tag',
    file: VERSION_FILE,
    message: `tag ${tag} points at ${commit.slice(0, 7)}, whose VERSION holds ${tagged}`,
    context: { tag, commit, tagged, version },
  };
}

/** Runs the four rows of the version check on the project at `root`. */
export function checkVersion(root: string, opts: VersionCheckOptions = {}): VersionReport {
  const file = fileFinding(root);
  const copies = [...findCopies(root, opts.patterns), ...sourceCopies(root, opts.sources ?? [])].filter(opts.isCopy ?? (() => true));
  if ('code' in file) return { version: null, copies, findings: [file] };
  const { version } = file;
  const findings: VersionFinding[] = copies
    .filter((c) => c.version !== version)
    .map((c) => ({
      code: 'release.version.copy',
      file: c.file,
      message: `holds version ${c.version}; VERSION holds ${version}`,
      context: { file: c.file, copy: c.version, version },
    }));
  for (const finding of [changelogFinding(root, version), tagFinding(root, version)]) if (finding !== null) findings.push(finding);
  return { version, copies, findings };
}

/**
 * Throws the first finding of the version check as a LaunchwrightError with its code. Returns the
 * report when the check passes.
 */
export function assertVersion(root: string, opts: VersionCheckOptions = {}): VersionReport & { version: string } {
  const report = checkVersion(root, opts);
  const first = report.findings[0];
  if (first !== undefined || report.version === null) {
    const lines = report.findings.map((f) => `${f.file} ${f.code} ${f.message}`);
    throw new LaunchwrightError(first?.code ?? 'release.version.file', `the version check fails:\n${lines.join('\n')}`, { context: { findings: report.findings } });
  }
  return { ...report, version: report.version };
}
