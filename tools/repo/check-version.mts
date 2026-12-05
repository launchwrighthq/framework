#!/usr/bin/env node
// The version check of the framework: the check of `lw check` on the root
// `VERSION`, every module, CLI, theme, tools and docs manifest, and the tag. The `deps` step of
// tools/repo/gate.sh runs it.
//   node --import tsx tools/repo/check-version.mts [--root <dir>]
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { checkVersion, type VersionReport, workspacePatterns } from '../../modules/release/ts/src/index.mts';
import { ROOT } from './framework-config.mts';

/**
 * The workspace patterns of the framework copies. The playground is a project with its own
 * `VERSION`, so its folders stay out.
 */
export function frameworkPatterns(root: string = ROOT): string[] {
  return workspacePatterns(root).filter((p) => !/^!?(\.\/)?playground(\/|$)/.test(p));
}

/** The version check of the framework at `root`. */
export function checkFrameworkVersion(root: string = ROOT): VersionReport {
  return checkVersion(root, { patterns: frameworkPatterns(root) });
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
