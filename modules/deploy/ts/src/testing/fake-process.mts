import { readFileSync } from 'node:fs';
import type { ProcessCall, ProcessResult, ProcessRunner } from '../services/process-runner.mts';

/** The answer of a handler: the fields it leaves out are exit 0 and empty output. */
export type FakeReply = Partial<ProcessResult>;

/**
 * Child processes in memory. Each handler gets the call and answers it, or returns undefined to
 * pass it on. A call that no handler answers exits 127. `run` gives each output line to the line
 * callback, stdout first. Tests read `calls`.
 */
export class FakeProcesses {
  readonly calls: ProcessCall[] = [];
  private readonly handlers: Array<(call: ProcessCall) => FakeReply | undefined> = [];

  /** Adds a handler. The handler added first answers first. */
  on(handler: (call: ProcessCall) => FakeReply | undefined): this {
    this.handlers.push(handler);
    return this;
  }

  /** Each call as one line: the command and its arguments. */
  lines(): string[] {
    return this.calls.map((c) => [c.command, ...c.args].join(' '));
  }

  readonly run: ProcessRunner = async (call, line = () => undefined) => {
    this.calls.push(call);
    let reply: FakeReply | undefined;
    for (const h of this.handlers) {
      reply = h(call);
      if (reply !== undefined) break;
    }
    const r: ProcessResult = reply === undefined ? { code: 127, stdout: '', stderr: `fake process: unknown command ${call.command} ${call.args.join(' ')}` } : { code: 0, stdout: '', stderr: '', ...reply };
    for (const text of [r.stdout, r.stderr]) for (const l of text.split('\n').filter((x) => x !== '')) line(l);
    return r;
  };
}

/**
 * A tailnet behind a fake `tailscale` command. `status --json` reports `Running` while `online`.
 * `up` with `--auth-key=file:<path>` joins when the file holds `key`. `logout` leaves.
 */
export class FakeTailnet extends FakeProcesses {
  online = false;
  /** The auth key each `up` read from its key file. */
  readonly keysRead: string[] = [];

  constructor(readonly key: string) {
    super();
    this.on((call) => {
      const verb = call.args.find((a) => !a.startsWith('-') && a !== 'tailscale');
      if (verb === 'status') return { stdout: JSON.stringify({ BackendState: this.online ? 'Running' : 'NeedsLogin' }) };
      if (verb === 'up') {
        const file = call.args.find((a) => a.startsWith('--auth-key=file:'))?.slice('--auth-key=file:'.length);
        const got = file === undefined ? '' : readFileSync(file, 'utf8');
        this.keysRead.push(got);
        if (got !== this.key) return { code: 1, stderr: 'backend error: invalid key' };
        this.online = true;
        return { stdout: 'Success.' };
      }
      if (verb === 'logout') {
        this.online = false;
        return {};
      }
      return undefined;
    });
  }
}

/**
 * A database behind a fake `lw db`, with the answers of the db module. `files` are the migrations
 * of the commit, `applied` the rows of the database. `pending` exits 1 and lists the files the
 * database lacks, and exits 3 when the database holds a name that `files` lacks. `migrate` applies.
 */
export class FakeMigrations extends FakeProcesses {
  readonly applied: string[];
  /** The `DATABASE_URL` of each call. */
  readonly urls: Array<string | undefined> = [];

  constructor(
    readonly files: string[],
    applied: string[] = [],
  ) {
    super();
    this.applied = [...applied];
    this.on((call) => {
      const at = call.args.indexOf('db');
      if (at < 0) return undefined;
      this.urls.push(call.env.DATABASE_URL);
      const unknown = this.applied.filter((n) => !this.files.includes(n));
      const pending = this.files.filter((n) => !this.applied.includes(n));
      if (call.args[at + 1] === 'pending') {
        if (unknown.length > 0) return { code: 3, stderr: `db.migrations.unknown: the database holds ${unknown.join(', ')}, which packages/db/migrations lacks. Check out a commit that holds them.` };
        return pending.length > 0 ? { code: 1, stdout: pending.map((n) => `${n}\n`).join('') } : {};
      }
      if (call.args[at + 1] === 'migrate') {
        this.applied.push(...pending);
        return { stdout: pending.length > 0 ? pending.map((n) => `applying ${n}\napplied ${n} in 0.1s\n`).join('') : 'no pending migrations\n' };
      }
      return undefined;
    });
  }
}
