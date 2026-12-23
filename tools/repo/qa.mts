#!/usr/bin/env node
/**
 * `pnpm lw-qa [--plan <file>] [--only <ids>] [--legs <names>]`: runs rows of a playground QA plan
 * on a devbox host and puts the report and the evidence in `playground/.lw/qa/<slug>/`.
 * `pnpm lw-qa --check <slug>` compares an unpacked run with its ledger again. `devbox run` copies
 * nothing back, so the host sends the files in its output (`qa-archive.mts`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { type Clock, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import { DevboxSshTarget, type TestTarget } from '@launchwrighthq/testing/commands';
import { FRAMEWORK_TEST_CONFIG, ROOT } from './framework-config.mts';
import { ArchiveReader, checkTarget, unpackTo } from './qa-archive.mts';
import { checkEvidence } from './qa-evidence.mts';
import { encodeRequest, REFUSED } from './qa-host.mts';

const DEFAULT_PLAN = 'playground/qa/2026-11-12-playground.shots.json';
const PLAN_SUFFIX = '.shots.json';
/** Linux refuses one argument over 128 KiB, and the request is one argument of `bash -c`. */
const MAX_REQUEST_CHARS = 100_000;
const USAGE = [
  'usage: pnpm lw-qa [--plan <file.shots.json>] [--only <row,...>] [--legs <leg,...>]',
  '       pnpm lw-qa --check <slug>',
].join('\n');

export interface QaDeps {
  /** The repository root: the plan paths start here, and the evidence goes under its playground. */
  root: string;
  target: Pick<TestTarget, 'exec'>;
  out: (line: string) => void;
  /** Gives the date of a report whose plan name has none. */
  clock: Clock;
}

interface QaArgs {
  plan: string;
  check: string | null;
  filter: string[];
}

export function parseQaArgs(argv: string[]): QaArgs {
  const text = { type: 'string' } as const;
  let values: { plan?: string; only?: string; legs?: string; check?: string };
  try {
    ({ values } = parseArgs({ args: argv, options: { plan: text, only: text, legs: text, check: text } }));
  } catch (cause) {
    throw new LaunchwrightError('qa.args', `${messageOf(cause)}\n${USAGE}`, { cause });
  }
  if (values.check !== undefined && Object.keys(values).length > 1) throw new LaunchwrightError('qa.args', `--check takes no other flag\n${USAGE}`);
  const filter = (['only', 'legs'] as const).flatMap((flag) => (values[flag] === undefined ? [] : [`--${flag}`, values[flag]]));
  return { plan: values.plan ?? DEFAULT_PLAN, check: values.check ?? null, filter };
}

/** The QA library takes no other report name. */
function checkedSlug(slug: string): string {
  if (!/^\d{4}-\d{2}-\d{2}(-[a-z0-9]+)+$/.test(slug)) throw new LaunchwrightError('qa.args', `"${slug}" is no report name: use YYYY-MM-DD-<name> in lower case with hyphens`);
  return slug;
}

/** The report name of a plan: the plan name, after the date of today when it starts with no date. */
function slugOf(plan: string, clock: Clock): string {
  const name = basename(plan, PLAN_SUFFIX);
  return checkedSlug(/^\d{4}-\d{2}-\d{2}-/.test(name) ? name : `${clock.date().toISOString().slice(0, 10)}-${name}`);
}

function readPlan(root: string, plan: string, clock: Clock): { file: string; slug: string; text: string } {
  const file = resolve(root, plan);
  if (!file.endsWith(PLAN_SUFFIX)) throw new LaunchwrightError('qa.args', `The plan ${plan} must end in ${PLAN_SUFFIX}`);
  if (!existsSync(file)) throw new LaunchwrightError('qa.args', `There is no plan at ${file}`);
  return { file, slug: slugOf(file, clock), text: readFileSync(file, 'utf8') };
}

const folderOf = (root: string, slug: string): string => join(root, 'playground', '.lw', 'qa', slug);

/** Prints the result of the hash check. Gives 1 when a file differs from the ledger. */
function printCheck(deps: QaDeps, slug: string): number {
  const { checked, problems } = checkEvidence(folderOf(deps.root, slug), slug);
  for (const problem of problems) deps.out(`lw-qa: ${problem}`);
  if (problems.length > 0) return 1;
  deps.out(`lw-qa: files that match the ledger: ${checked}`);
  return 0;
}

/** Gives the exit code of the pass, 1 for bad evidence, 2 for a wrong row, leg or plan, or 3 when devbox did not run it. */
export async function runQa(argv: string[], deps: QaDeps): Promise<number> {
  const args = parseQaArgs(argv);
  if (args.check !== null) return printCheck(deps, checkedSlug(args.check));

  const { file, slug, text } = readPlan(deps.root, args.plan, deps.clock);
  const folder = folderOf(deps.root, slug);
  checkTarget(folder, slug, file);
  const request = encodeRequest({ slug, plan: text, filter: args.filter });
  if (request.length > MAX_REQUEST_CHARS) throw new LaunchwrightError('qa.args', `The plan ${args.plan} is too large to send. Split it into smaller plans.`);
  if (deps.target.exec === undefined) throw new LaunchwrightError('qa.target', 'The test target cannot run a command');

  const archive = new ArchiveReader();
  const onLine = (line: string): void => {
    if (!archive.take(line)) deps.out(line);
  };
  const result = await deps.target.exec(`node --import tsx tools/repo/qa-host.mts ${request}`, { cwd: deps.root, onLine });
  if (result.kind === 'infra') {
    deps.out(`lw-qa: devbox infra ${result.code}: ${result.message}`);
    return 3;
  }
  if (result.code === REFUSED) return REFUSED;
  const files = archive.files();
  if (files === null) {
    deps.out(`lw-qa: the host sent no evidence. The run exited ${result.code}, and its output above says why.`);
    return result.code === 0 ? 1 : result.code;
  }
  unpackTo(folder, slug, files, file);
  if (args.filter.length > 0 && file === join(folder, `${slug}${PLAN_SUFFIX}`)) {
    deps.out(`lw-qa: kept ${relative(deps.root, file)} with all of its rows. The report covers only the rows of this run.`);
  }
  const report = join(folder, `${slug}.md`);
  deps.out(`lw-qa: report ${relative(deps.root, report)}`);
  const evidence = printCheck(deps, slug);
  return evidence === 0 ? result.code : evidence;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { version } = FRAMEWORK_TEST_CONFIG.testing.targets.devbox;
    process.exitCode = await runQa(process.argv.slice(2), { root: ROOT, target: new DevboxSshTarget({ version }), out: (line) => void process.stdout.write(`${line}\n`), clock: systemClock });
  } catch (error) {
    process.stderr.write(`lw-qa: ${messageOf(error)}\n`);
    process.exitCode = error instanceof LaunchwrightError && error.code === 'qa.args' ? REFUSED : 1;
  }
}
