// `lw errors list|show|smoke|dsn`: read the error tracker of the project from a terminal, and
// prove a DSN end to end after a deploy.
import { CLOCK, type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { sha256 } from '@launchwrighthq/kernel/fs';
import type { ErrorTracker } from '../drivers/errors/contract.mts';
import type { ErrorManager } from '../services/managers.mts';
import { ERRORS } from '../tokens.mts';

export interface ErrorsCommandOptions {
  out: (line: string) => void;
  err: (line: string) => void;
  app: { get(token: typeof ERRORS): ErrorManager; get(token: typeof CLOCK): Clock };
}

const USAGE = [
  'usage: lw errors list [--query TEXT] [--limit N] [--driver NAME]   the issues, newest first (default query is:unresolved)',
  '       lw errors show ID [--driver NAME]                          one issue and its newest event',
  '       lw errors smoke [--attempts N] [--wait MS] [--driver NAME] send one test event and wait until the tracker stores it',
  '       lw errors dsn [--reveal] [--driver NAME]                   the client keys of the project; --reveal prints each public DSN',
];

const SPEC = { values: ['query', 'limit', 'driver', 'attempts', 'wait'], switches: ['reveal'] } as const;

type Flags = { query?: string; limit?: string; driver?: string; attempts?: string; wait?: string; reveal?: boolean };

function usageError(message: string): UsageError {
  return new UsageError(message);
}

function positive(text: string | undefined, fallback: number, flag: string): number {
  const n = Number(text ?? fallback);
  if (!Number.isInteger(n) || n < 1) throw usageError(`${flag} must be a positive integer`);
  return n;
}

type IssueTracker = Required<Pick<ErrorTracker, 'listIssues' | 'getIssue' | 'hasEvent' | 'projectKeys'>> & ErrorTracker;

function tracker(opts: ErrorsCommandOptions, flags: Flags): IssueTracker {
  const d = opts.app.get(ERRORS).driver(flags.driver);
  if (!d.supports('issues')) throw usageError(`the error tracker ${d.name} cannot read issues; use sentry with apiToken, organization and project`);
  return d as IssueTracker;
}

async function list(opts: ErrorsCommandOptions, flags: Flags): Promise<number> {
  const issues = await tracker(opts, flags).listIssues({ ...(flags.query ? { query: flags.query } : {}), limit: positive(flags.limit, 20, '--limit') });
  for (const i of issues) opts.out(`${i.id} ${String(i.count).padStart(6)} ${i.lastSeen} ${i.level.padEnd(7)} ${i.title}`);
  opts.err(`${issues.length} issues`);
  return 0;
}

async function show(opts: ErrorsCommandOptions, flags: Flags, id: string | undefined): Promise<number> {
  if (!id) throw usageError('lw errors show needs an issue ID');
  const issue = await tracker(opts, flags).getIssue(id);
  if (!issue) {
    opts.err(`no issue ${id}`);
    return 1;
  }
  opts.out(`issue ${issue.id}: ${issue.title}`);
  opts.out(`level ${issue.level}, status ${issue.status}, ${issue.count} events, first ${issue.firstSeen}, last ${issue.lastSeen}`);
  if (issue.culprit) opts.out(`culprit ${issue.culprit}`);
  if (issue.latest) {
    opts.out(`latest event ${issue.latest.eventId}`);
    for (const e of issue.latest.exception) opts.out(`  ${e.type}: ${e.value}`);
    for (const [k, v] of Object.entries(issue.latest.tags)) opts.out(`  tag ${k}=${v}`);
  }
  return 0;
}

async function smoke(opts: ErrorsCommandOptions, flags: Flags): Promise<number> {
  const d = tracker(opts, flags);
  const attempts = positive(flags.attempts, 10, '--attempts');
  const wait = positive(flags.wait, 3000, '--wait');
  const clock = opts.app.get(CLOCK);
  const id = await d.capture(new Error(`lw errors smoke ${clock.date().toISOString()}`), { level: 'warning', tags: { smoke: 'true' } });
  await d.flush();
  opts.out(`sent event ${id}`);
  for (let n = 1; n <= attempts; n++) {
    if (await d.hasEvent(id)) {
      opts.out(`the tracker stored event ${id} (attempt ${n})`);
      return 0;
    }
    if (n < attempts) await clock.sleep(wait);
  }
  opts.err(`the tracker did not store event ${id} after ${attempts} reads ${wait} ms apart`);
  return 1;
}

async function dsn(opts: ErrorsCommandOptions, flags: Flags): Promise<number> {
  for (const key of await tracker(opts, flags).projectKeys()) {
    const where = key.dsn === '' ? '(no DSN)' : `${new URL(key.dsn).host}${new URL(key.dsn).pathname}`;
    const print = flags.reveal ? key.dsn : `${where} sha256 ${sha256(key.dsn).slice(0, 8)}`;
    opts.out(`${key.id} ${key.active ? 'active' : 'inactive'} ${key.name}: ${print}`);
  }
  return 0;
}

async function run(args: string[], opts: ErrorsCommandOptions): Promise<number> {
  const [sub, ...rest] = args;
  const parsed = parseCommandArgs(SPEC, rest);
  const values: Flags = { ...parsed.values, ...(parsed.switches.has('reveal') ? { reveal: true } : {}) };
  if (sub === 'list') return list(opts, values);
  if (sub === 'show') return show(opts, values, parsed.positionals[0]);
  if (sub === 'smoke') return smoke(opts, values);
  if (sub === 'dsn') return dsn(opts, values);
  throw usageError(sub === undefined ? 'lw errors needs a subcommand' : `unknown subcommand ${sub}`);
}

/** The command spec. The CLI boots the app and registers it under its name. */
export const errorsCommand = {
  name: 'errors',
  summary: 'Read the issues of the error tracker, send a smoke event and list the project DSNs',
  app: 'boot' as const,
  async run(args: string[], opts: ErrorsCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      const usage = error instanceof UsageError;
      opts.err(usage ? error.message : `${error.code}: ${error.message}`);
      if (usage) for (const line of USAGE) opts.err(line);
      return usage ? 2 : 1;
    }
  },
};

export default errorsCommand;
