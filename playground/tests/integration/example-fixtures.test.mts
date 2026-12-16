// The gate check of the example fixtures: the recorder of `lw example record` visits every route of
// each example on examples/server.mts, and the calls and answer shapes must match the committed
// fixtures. A failure names the call: run `lw example record <name>` and commit the fixtures.
import { join } from 'node:path';
import { type Browser, chromium } from '@playwright/test';
import { exampleEntry, loadExampleAdapter, recordExample, startExampleServer } from '@launchwrighthq/build';
import { fixtureFileName } from '@launchwrighthq/http/demo';
import { systemClock } from '@launchwrighthq/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { callShapes, committedTexts, recorderBrowser, shapeChanges } from '../support/example-fixtures.mts';
import { headlessShell, PLAYGROUND } from '../support/playground.mts';

const NAMES = ['admin', 'client'] as const;
const recorded = new Map<string, Map<string, string>>();
let browser: Browser | undefined;

/** Records example `name` into memory. */
async function record(name: string): Promise<Map<string, string>> {
  const entry = exampleEntry(projectConfig.modules as Record<string, unknown>, name);
  const adapter = await loadExampleAdapter(PLAYGROUND, entry);
  const routes = [...new Set([...(await adapter.routes({ root: PLAYGROUND, entry })), ...entry.routes])];
  return recordExample({
    root: PLAYGROUND,
    entry,
    routes,
    startServer: (opts) => startExampleServer({ ...opts, env: process.env }),
    launchBrowser: () => Promise.resolve(recorderBrowser(browser as Browser)),
    fileName: fixtureFileName,
    clock: systemClock,
  });
}

beforeAll(async () => {
  browser = await chromium.launch({ executablePath: headlessShell() });
});

afterAll(async () => {
  await browser?.close();
});

for (const name of NAMES) {
  describe(`the ${name} example`, () => {
    beforeAll(async () => {
      recorded.set(name, await record(name));
    });

    it(`records the committed calls and answer shapes of the ${name} example`, async () => {
      const committed = callShapes(await committedTexts(join(PLAYGROUND, 'examples', name, 'fixtures')));
      expect(shapeChanges(committed, callShapes((recorded.get(name) as Map<string, string>).values()))).toEqual([]);
    });
  });
}
