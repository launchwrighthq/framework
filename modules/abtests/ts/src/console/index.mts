// @launchwrighthq/abtests/console: the console endpoints of `abtests`. The pages are in
// `@launchwrighthq/abtests/console/react`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { listTests, testResults, writeSplit } from './http/abtests.mts';

export { type ResultsView, resultsSchema, type TestRowView, testRowSchema } from './http/abtests.mts';

/**
 * `GET /v1/console/abtests` (`abtests.read`), `GET /v1/console/abtests/:name` (`abtests.read`,
 * query `from`, `to`) and `PUT /v1/console/abtests/:name` (`abtests.write`, body `{ enabled,
 * weights, reason }`). Pass it to `consoleRoutes(app, { extensions: [abtestsConsole] })`.
 */
export const abtestsConsole: ConsoleExtension = {
  module: 'abtests',
  endpoints(a) {
    a.get('/abtests', listTests, { id: 'console.abtests.list' });
    a.get('/abtests/:name', testResults, { id: 'console.abtests.results' });
    a.put('/abtests/:name', writeSplit, { id: 'console.abtests.split' });
  },
};
