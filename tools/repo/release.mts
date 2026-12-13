#!/usr/bin/env node
// `pnpm lw-release [patch|minor|major|<X.Y.Z>] [--push] [--dry-run]`: `lw release` for the
// framework itself. It runs the release service with the framework layout:
// a commit whose scope names a module goes to `modules/<scope>/CHANGELOG.md`, and the root
// CHANGELOG.md gets the other commits and the module table. The gate is the verify command. The
// release writes only the copies of tools/repo/check-version.mts, so the other npm manifests, every
// pyproject.toml and uv.lock keep their bytes.
import { pathToFileURL } from 'node:url';
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { type ReleaseOptions, runRelease, type ShellRunner } from '../../modules/release/ts/src/index.mts';
import { frameworkCopy, frameworkPatterns, VERSIONED_SOURCES } from './check-version.mts';
import { FRAMEWORK_HARNESS, ROOT } from './framework-config.mts';

export interface FrameworkReleaseOptions {
  out: (line: string) => void;
  err: (line: string) => void;
  /** Default: the framework root. */
  root?: string;
  /** Default: `harness.baseBranch` of the framework config. */
  base?: string;
  /** Default: now. */
  now?: Date;
  /** Runs the gate and the lockfile commands. Default: a shell. */
  run?: ShellRunner;
}

const USAGE = 'usage: pnpm lw-release [patch|minor|major|<X.Y.Z>] [--push] [--dry-run]';

/** The options of the release service for the framework, from the arguments of `pnpm lw-release`. */
export function frameworkReleaseOptions(args: string[], opts: FrameworkReleaseOptions): ReleaseOptions {
  const flags = args.filter((a) => a.startsWith('-'));
  const words = args.filter((a) => !a.startsWith('-'));
  const unknown = flags.find((f) => f !== '--push' && f !== '--dry-run');
  if (unknown !== undefined) throw new LaunchwrightError('release.usage', `unknown option ${unknown}; ${USAGE}`);
  if (words.length > 1) throw new LaunchwrightError('release.usage', `one bump, not ${words.join(' ')}; ${USAGE}`);
  const root = opts.root ?? ROOT;
  return {
    root,
    layout: 'framework',
    base: opts.base ?? FRAMEWORK_HARNESS.baseBranch,
    verify: FRAMEWORK_HARNESS.gateCommand,
    patterns: frameworkPatterns(root),
    isCopy: frameworkCopy,
    sources: VERSIONED_SOURCES,
    push: flags.includes('--push'),
    dryRun: flags.includes('--dry-run'),
    now: opts.now ?? systemClock.date(),
    out: opts.out,
    ...(words[0] === undefined ? {} : { bump: words[0] }),
    ...(opts.run === undefined ? {} : { run: opts.run }),
  };
}

/** Runs the framework release. Gives the exit code: 2 for a usage or bump error, 1 for another refusal. */
export function frameworkRelease(args: string[], opts: FrameworkReleaseOptions): number {
  try {
    runRelease(frameworkReleaseOptions(args, opts));
    return 0;
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    opts.err(`lw-release: ${err.code}: ${err.message}`);
    return err.code === 'release.usage' || err.code === 'release.bump' ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = frameworkRelease(process.argv.slice(2), {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  });
}
