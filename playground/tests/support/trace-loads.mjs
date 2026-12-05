// Preloaded with `node --import`: prints each module URL that Node loads to stderr as `load <url>`.
// The completion check reads it to see which files of the CLI a tab press loads.
import { registerHooks } from 'node:module';

registerHooks({
  load(url, context, next) {
    process.stderr.write(`load ${url}\n`);
    return next(url, context);
  },
});
