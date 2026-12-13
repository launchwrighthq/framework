#!/usr/bin/env node
// The version check of the framework: the check of `lw check` on the root `VERSION`, the npm
// manifests of `VERSIONED_MANIFESTS`, the source files of `VERSIONED_SOURCES`, and the tag. Every other npm manifest and every
// pyproject.toml holds `STAMPED_VERSION`, and tools/release/pack.mjs writes the release version
// into each packed package.json and wheel, so a release commit leaves them and uv.lock alone. The
// `deps` step of tools/repo/gate.sh runs it.
//   node --import tsx tools/repo/check-version.mts [--root <dir>]
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { checkVersion, findCopies, type VersionCopy, type VersionFinding, type VersionReport, workspacePatterns } from '../../modules/release/ts/src/index.mts';
import { ROOT } from './framework-config.mts';

/**
 * The workspace patterns of the framework copies. The playground is a project with its own
 * `VERSION`, so its folders stay out.
 */
export function frameworkPatterns(root: string = ROOT): string[] {
  return workspacePatterns(root).filter((p) => !/^!?(\.\/)?playground(\/|$)/.test(p));
}

/**
 * The npm manifests whose version a reader in the repository needs at the release version. The
 * CLI reads its own for `--version`, `lw upgrade` and the ranges that `lw new` and `lw add` write.
 * `lw theme new` reads the ui manifest for its range. observe reads its own for the SDK version.
 */
export const VERSIONED_MANIFESTS: readonly string[] = ['cli/package.json', 'modules/ui/ts/package.json', 'modules/observe/ts/package.json'];

/**
 * The version module of the observe Python package. Its pyproject holds `STAMPED_VERSION`, so
 * observe reads its SDK version here, in a checkout, a git tag install and a wheel alike.
 */
export const OBSERVE_VERSION_SOURCE = 'modules/observe/py/src/launchwright/observe/services/package.py';

/** The source files that hold `VERSION`. */
export const VERSIONED_SOURCES: readonly string[] = [OBSERVE_VERSION_SOURCE];

/** The version of every other framework npm manifest and of every pyproject.toml. */
export const STAMPED_VERSION = '0.0.0';

/** True for a version field that holds `VERSION`: the listed npm manifests and source files. */
export function frameworkCopy(copy: VersionCopy): boolean {
  return VERSIONED_MANIFESTS.includes(copy.file) || VERSIONED_SOURCES.includes(copy.file);
}

function stampedFinding(copy: VersionCopy): VersionFinding {
  return {
    code: 'release.version.copy',
    file: copy.file,
    message: `holds version ${copy.version}; it must hold ${STAMPED_VERSION}, because the pack writes the release version`,
    context: { file: copy.file, copy: copy.version, version: STAMPED_VERSION },
  };
}

/** The version check of the framework at `root`. */
export function checkFrameworkVersion(root: string = ROOT): VersionReport {
  const patterns = frameworkPatterns(root);
  const report = checkVersion(root, { patterns, isCopy: frameworkCopy, sources: VERSIONED_SOURCES });
  const stamped = findCopies(root, patterns).filter((c) => !frameworkCopy(c) && c.version !== STAMPED_VERSION);
  return { ...report, findings: [...report.findings, ...stamped.map(stampedFinding)] };
}

/** Prints one line per finding, or the agreement line. Gives the exit code. */
export function runCheck(root: string, out: (line: string) => void): number {
  const report = checkFrameworkVersion(root);
  for (const f of report.findings) out(`${f.file} ${f.code} ${f.message}`);
  if (report.findings.length > 0) return 1;
  out(`version ${report.version}: ${report.copies.length} copies agree`);
  return 0;
}

function rootArg(argv: string[]): string {
  if (argv.length === 0) return ROOT;
  if (argv.length === 2 && argv[0] === '--root' && argv[1]) return argv[1];
  throw new LaunchwrightError('release.usage', `usage: check-version.mts [--root <dir>], not ${argv.join(' ')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runCheck(rootArg(process.argv.slice(2)), (line) => process.stdout.write(`${line}\n`));
}
