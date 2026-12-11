// The document policy sources that the GA4 tag needs. The shape fits `DocumentCspSources` of
// `@launchwrighthq/http`, so `documentCsp(html, ga4CspSources(cfg))` takes the result as it is.
// This file imports no `http` code, so the browser part can import the subpath.
import { type Ga4Config, type Ga4Surface, GA4_SURFACES } from '../config.mts';
import { type Ga4PageSettings, type Ga4PublicSettings, type Ga4SurfaceSettings, ga4PublicSettings } from './settings.mts';

const TAG_MANAGER = 'https://www.googletagmanager.com';
/** The scripts of gtag.js only. A source of the whole host would also allow `gtm.js`, a Tag Manager container of any account. */
const TAG_SCRIPTS = `${TAG_MANAGER}/gtag/`;
/** The hosts of the collect requests and the pixel fallback of gtag.js. */
const COLLECT_HOSTS = Object.freeze(['https://*.google-analytics.com', 'https://*.analytics.google.com', TAG_MANAGER]);
/** Partytown runs a service worker of the origin and a worker from a `blob:` address. */
const PARTYTOWN_WORKER = Object.freeze(["'self'", 'blob:']);
const UNSAFE_EVAL = "'unsafe-eval'";

/** The extra sources of `script-src`, `worker-src`, `connect-src` and `img-src`. */
export interface Ga4CspSources {
  script: string[];
  worker: string[];
  connect: string[];
  img: string[];
}

export interface Ga4CspOptions {
  /** Only the sources of this surface. Absent: the union of the sources of every surface. */
  surface?: Ga4Surface;
  /** Adds `'unsafe-eval'` to `script` for the worker loader. A parsed config passes its own `allowEval`. */
  allowEval?: boolean;
}

type Ga4CspInput = Ga4Config | Ga4PublicSettings | Ga4PageSettings;

function surfacesOf(input: Ga4CspInput, surface: Ga4Surface | undefined): Ga4SurfaceSettings[] {
  if ('surface' in input) return surface === undefined || surface === input.surface ? [input] : [];
  const settings = 'surfaces' in input ? input : ga4PublicSettings(input);
  return (surface === undefined ? GA4_SURFACES : [surface]).map((s) => settings.surfaces[s]);
}

/**
 * The document policy sources of the GA4 tag. A surface with no tag, or with loader `off`, adds
 * none, and `server` mode adds none at all. The `main` loader adds the tag script and the collect
 * hosts. The `worker` loader adds the same and `worker-src 'self' blob:`, and `'unsafe-eval'`
 * when `allowEval` is true. The server container address goes into `connect` when the config
 * sets one. The lists are the union over the chosen surfaces, with no repeat.
 */
export function ga4CspSources(input: Ga4CspInput, options: Ga4CspOptions = {}): Ga4CspSources {
  const out: Ga4CspSources = { script: [], worker: [], connect: [], img: [] };
  if (input.mode === 'server') return out;
  const allowEval = options.allowEval ?? ('allowEval' in input ? input.allowEval : false);
  const add = (list: string[], items: readonly string[]): void => {
    for (const item of items) if (!list.includes(item)) list.push(item);
  };
  for (const s of surfacesOf(input, options.surface)) {
    if (s.loader === 'off' || s.tags.length === 0) continue;
    add(out.script, [TAG_SCRIPTS]);
    add(out.connect, COLLECT_HOSTS);
    add(out.img, COLLECT_HOSTS);
    if (input.serverContainerUrl !== undefined) add(out.connect, [new URL(input.serverContainerUrl).origin]);
    if (s.loader !== 'worker') continue;
    add(out.worker, PARTYTOWN_WORKER);
    if (allowEval) add(out.script, [UNSAFE_EVAL]);
  }
  return out;
}
