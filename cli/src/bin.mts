// The `lw` entry file (`dist/main.mjs`). It turns on the compile cache of Node before it loads the
// CLI bundle, so a later run skips most of the compile. A tab press (`lw __complete`) first tries
// the completion cache of the project, which needs only this file and a small chunk.
import { enableCompileCache } from 'node:module';
import { fileURLToPath } from 'node:url';
import { completeFromCache } from './complete-cache.mts';
import { COMPLETE_COMMAND } from './complete.mts';

enableCompileCache();
const self = fileURLToPath(import.meta.url);
const cached = process.argv[2] === COMPLETE_COMMAND ? await completeFromCache(process.argv.slice(3), process.cwd(), self) : null;
if (cached === null) {
  const { runEntry } = await import('./main.mts');
  runEntry(self);
} else {
  process.stdout.write(cached);
}
