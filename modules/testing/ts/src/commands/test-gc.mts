// `lw test gc`: drops the test databases of removed checkouts and old schemas, deletes the vhosts
// of ended runs and removes the Redis of removed checkouts.
import { type DbSection, gcTestServices } from '../services/gc.mts';
import { reportError, runIo, serviceWaits, type TestSubcommandOptions } from './test-services.mts';
import { sectionOf, type TestSubcommand } from './test.command.mts';

export function gcCommand(opts: TestSubcommandOptions = {}): TestSubcommand {
  return {
    name: 'gc',
    summary: 'Drop the test databases, vhosts and Redis of removed checkouts, and the old schemas of this checkout',
    async run(args, cmd) {
      const { root, out, err } = runIo(opts, cmd);
      if (args.length > 0) {
        err(`lw test gc: takes no argument, got ${args.join(' ')}`);
        err('usage: lw test gc');
        return 2;
      }
      try {
        const result = await gcTestServices(root, { ...serviceWaits(cmd), db: sectionOf<DbSection>(cmd?.config, 'db'), project: cmd?.cwd, ...opts });
        out(`databases dropped: ${result.databases.length}${result.databases.length > 0 ? ` (${result.databases.join(', ')})` : ''}`);
        out(`vhosts deleted: ${result.vhosts.length}${result.vhosts.length > 0 ? ` (${result.vhosts.join(', ')})` : ''}`);
        out(`checkout Redis removed: ${result.redis.length}${result.redis.length > 0 ? ` (${result.redis.join(', ')})` : ''}`);
        return 0;
      } catch (cause) {
        return reportError('gc', cause, err);
      }
    },
  };
}

export default gcCommand();
