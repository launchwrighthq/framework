// The gate check of the example fixtures: `lw example record <name> --check` of each entry of
// build.examples, all at the same time, on the newest headless shell of the browser cache. Each
// visits every route on examples/server.mts, and the calls and answer shapes must match the
// committed fixtures. The gate step `examples` of the framework runs it: the showcase seed alone
// takes about 150 s, over the 120 s hook limit of Vitest. A failure names the call: run
// `lw example record <name>` and commit the fixtures.
import { exampleCommand, exampleEntries, launchChromium } from '@launchwrighthq/build';
import projectConfig from '../launchwright.config.ts';
import { headlessShell, PLAYGROUND } from '../tests/support/playground.mts';

const sections = projectConfig.modules as Record<string, unknown>;

/** Exit 0 when the record of example `name` matches its fixtures. Each line of the record goes to stdout with the name in front. */
async function check(name: string): Promise<number> {
  const line = (text: string): void => void process.stdout.write(`${name}: ${text}\n`);
  return exampleCommand.run(['record', name, '--check'], {
    cwd: PLAYGROUND,
    out: line,
    err: line,
    config: sections,
    parts: { launchBrowser: (root) => launchChromium(root, { executablePath: headlessShell() }) },
  });
}

const names = exampleEntries(sections).map((e) => e.name);
const runs = await Promise.allSettled(names.map(check));
let failed = 0;
runs.forEach((run, i) => {
  if (run.status === 'fulfilled' && run.value === 0) return;
  failed += 1;
  if (run.status === 'rejected') process.stderr.write(`${names[i] ?? ''}: ${run.reason instanceof Error ? (run.reason.stack ?? run.reason.message) : String(run.reason)}\n`);
});
process.stdout.write(`examples: ${names.length - failed} of ${names.length} match their fixtures\n`);
process.exitCode = failed === 0 ? 0 : 1;
