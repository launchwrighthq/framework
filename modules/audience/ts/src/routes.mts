// The routes of `audience`: console endpoints under `/v1/console/audience`. Pass
// `audienceConsole` to `consoleRoutes(app, { extensions: [audienceConsole] })`. A project without
// the module passes nothing, so every audience endpoint answers 404.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { getAcquisition, getDevices, getGeo, getLanguages, getOptions, getReach } from './http/audience.mts';
import { getSeoPages, getSeoQueries } from './http/seo.mts';

/**
 * `GET /v1/console/audience/options`, `/geo`, `/acquisition`, `/devices`, `/reach`, `/languages`,
 * `/seo/queries` and `/seo/pages`, each with `audience.read`.
 */
export const audienceConsole: ConsoleExtension = {
  module: 'audience',
  endpoints(a) {
    a.get('/audience/options', getOptions, { id: 'console.audience.options' });
    a.get('/audience/geo', getGeo, { id: 'console.audience.geo' });
    a.get('/audience/acquisition', getAcquisition, { id: 'console.audience.acquisition' });
    a.get('/audience/devices', getDevices, { id: 'console.audience.devices' });
    a.get('/audience/reach', getReach, { id: 'console.audience.reach' });
    a.get('/audience/languages', getLanguages, { id: 'console.audience.languages' });
    a.get('/audience/seo/queries', getSeoQueries, { id: 'console.audience.seo.queries' });
    a.get('/audience/seo/pages', getSeoPages, { id: 'console.audience.seo.pages' });
  },
};

export default audienceConsole;
