// `lw auth user export|erase|restore <user id>`: the user data operations of `USER_DATA_SERVICE`.
import { LaunchwrightError, type Token } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { USER_DATA_SERVICE } from '../tokens.mts';

export interface AuthCommandOptions {
  /** The booted app. `lw` passes it, because the spec sets `app: 'boot'`. */
  app: { get<T>(token: Token<T>): T };
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = [
  'usage: lw auth user export <user id>   print every row of the user as JSON, without credentials',
  '       lw auth user erase <user id>    wipe the personal data of the user in every module',
  '       lw auth user restore <user id>  undo the soft delete of an erasure within the grace period',
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function user(verb: string, userId: string, opts: AuthCommandOptions): Promise<number> {
  const service = opts.app.get(USER_DATA_SERVICE);
  if (verb === 'export') {
    opts.out(JSON.stringify(await service.exportUser(userId), null, 2));
    return 0;
  }
  if (verb === 'erase') {
    const r = await service.eraseUser(userId);
    const tables = Object.entries(r.tables).map(([name, n]) => `${name} ${n}`);
    opts.out(`erased user ${userId}: ${tables.length > 0 ? tables.join(', ') : 'no marked rows'}; hooks ${r.hooks.join(', ') || 'none'}`);
    return 0;
  }
  if (verb === 'restore') {
    const r = await service.restoreUser(userId);
    opts.out(`restored user ${userId}: ${r.rows} rows`);
    return 0;
  }
  throw new UsageError(`unknown user subcommand ${verb}`);
}

/** The command spec. The CLI registers it under its name and boots the app. `run` returns the exit code. */
export const authCommand = {
  name: 'auth',
  summary: 'Export, erase and restore the data of one user',
  app: 'boot' as const,
  async run(args: string[], opts: AuthCommandOptions): Promise<number> {
    try {
      const [sub, verb, userId, extra] = parseCommandArgs({}, args).positionals;
      if (sub !== 'user') throw new UsageError(sub === undefined ? 'no subcommand' : `unknown subcommand ${sub}`);
      if (verb === undefined || userId === undefined) throw new UsageError('user needs a verb and a user id');
      if (extra !== undefined) throw new UsageError(`unexpected argument ${extra}`);
      if (!UUID.test(userId)) throw new UsageError(`${userId} is not a user id`);
      return await user(verb, userId, opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(`lw auth: ${error.message}`);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (error instanceof LaunchwrightError) {
        opts.err(`lw auth: ${error.code}: ${error.message}`);
        return 1;
      }
      throw error;
    }
  },
};

export default authCommand;
