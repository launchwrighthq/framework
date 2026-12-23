// `node --import tsx tests/support/qa-rows-main.mts <plan.shots.json> [--only <ids>] [--legs <names>]`
// from the playground folder runs the rows and exits with the code of the pass.
// `tools/repo/qa-host.mts` starts it on the devbox host.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';
import solid from 'vite-plugin-solid';
import { BROWSERS_PATH, PLAYGROUND } from './playground.mts';
import { LUCIDE_SSR, SOLID_FILES } from './vite-plugins.mts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { only: { type: 'string' }, legs: { type: 'string' } } });
const [plan] = positionals;
if (plan === undefined || positionals.length > 1) throw new Error('usage: qa-rows-main.mts <plan.shots.json> [--only <ids>] [--legs <names>]');

process.env['PLAYWRIGHT_BROWSERS_PATH'] = BROWSERS_PATH;

const vite = await createServer({
  root: PLAYGROUND,
  configFile: false,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  // The QA library imports the world files and the QA app of the project, so Vite loads the library
  // too. Native Node cannot load the Solid pages of the QA app.
  ssr: { noExternal: [...LUCIDE_SSR.noExternal, /^@launchwrighthq\/qa-engine/] },
  plugins: [solid({ ssr: true, include: SOLID_FILES })],
});
let code = 1;
try {
  const { runRows } = (await vite.ssrLoadModule('/tests/support/qa-rows.mts')) as typeof import('./qa-rows.mts');
  code = await runRows({ plan: resolve(plan), only: values.only, legs: values.legs, out: (line) => void process.stdout.write(`${line}\n`) });
} finally {
  await vite.close();
}
// A timer or a database handle of the QA app must not hold the host after the pass.
process.exit(code);
