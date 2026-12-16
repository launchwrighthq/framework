// The gate check of the example fixtures: `lw example record <name> --check` visits every route of
// each example on examples/server.mts, and the calls and answer shapes must match the committed
// fixtures. A failure names the call: run `lw example record <name>` and commit the fixtures.
import { exampleCommand, launchChromium } from '@launchwrighthq/build';
import { beforeAll, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { headlessShell, PLAYGROUND } from '../support/playground.mts';

interface CheckRun {
  code: number;
  out: string[];
  err: string[];
}

/** Runs `lw example record <name> --check` in this process, on the newest headless shell of the browser cache. */
async function recordCheck(name: string): Promise<CheckRun> {
  const run: CheckRun = { code: -1, out: [], err: [] };
  run.code = await exampleCommand.run(['record', name, '--check'], {
    cwd: PLAYGROUND,
    out: (line) => run.out.push(line),
    err: (line) => run.err.push(line),
    config: projectConfig.modules as Record<string, unknown>,
    parts: { launchBrowser: (root) => launchChromium(root, { executablePath: headlessShell() }) },
  });
  return run;
}

for (const name of ['admin', 'client']) {
  describe(`lw example record ${name} --check`, () => {
    let run: CheckRun | undefined;

    // The record visits every route in a browser, so it runs in the hook, which has the longer limit.
    beforeAll(async () => {
      run = await recordCheck(name);
    });

    it(`finds the committed calls and answer shapes of the ${name} example`, () => {
      expect(run?.err).toEqual([]);
      expect(run?.code).toBe(0);
    });
  });
}
