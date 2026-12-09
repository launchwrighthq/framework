// The public part of `analytics.ga4`: what the page payload carries to the browser. It never
// holds an API secret. The page reads it back with `readGa4Settings`.
import {
  type Ga4Campaign,
  type Ga4Config,
  type Ga4Loader,
  type Ga4Mode,
  type Ga4Start,
  type Ga4Surface,
  type Ga4TagKind,
  GA4_SURFACES,
  ga4SurfaceLoader,
  ga4Tags,
} from '../config.mts';
import type { Ga4Via } from './catalogue.mts';

/** The name of the GA4 part in the client settings of a page (`settings.parts.ga4`). */
export const GA4_SETTINGS_PART = 'ga4';

/** One tag as the page sees it: no API secret. */
export interface Ga4PublicTag {
  name: string;
  measurementId: string;
  kind: Ga4TagKind;
  campaign?: Ga4Campaign;
  /** The events that go to this tag only. Absent: every event. */
  events?: string[];
}

/** The tags and the loader of one surface. The first tag loads gtag.js. */
export interface Ga4SurfaceSettings {
  loader: Ga4Loader;
  tags: Ga4PublicTag[];
}

/** The public part of `analytics.ga4`, for every surface. */
export interface Ga4PublicSettings {
  /** The short form id, when the config uses it. */
  measurementId?: string;
  mode: Ga4Mode;
  start: Ga4Start;
  startCeilingMs: number;
  vitals: boolean;
  strict: boolean;
  /** The `via` overrides of `analytics.ga4.events`. */
  events: Record<string, { via?: Ga4Via | undefined }>;
  serverContainerUrl?: string;
  collectPath: string;
  surfaces: Record<Ga4Surface, Ga4SurfaceSettings>;
}

/** The public settings of the surface that a page runs on. */
export interface Ga4PageSettings extends Omit<Ga4PublicSettings, 'surfaces'>, Ga4SurfaceSettings {
  surface: Ga4Surface;
  /** The base path of the app: `/`, or the mount of a Mini App such as `/tg/`. */
  base?: string;
}

/** The public part of a parsed `analytics.ga4` section. Each surface lists only its own tags. */
export function ga4PublicSettings(cfg: Ga4Config): Ga4PublicSettings {
  const tags = ga4Tags(cfg);
  const surface = (s: Ga4Surface): Ga4SurfaceSettings => ({
    loader: ga4SurfaceLoader(cfg, s),
    tags: tags
      .filter((t) => t.surfaces.includes(s))
      .map((t) => ({
        name: t.name,
        measurementId: t.measurementId,
        kind: t.kind,
        ...(t.campaign === undefined ? {} : { campaign: { ...t.campaign } }),
        ...(t.events === undefined ? {} : { events: [...t.events] }),
      })),
  });
  return {
    ...(cfg.measurementId === undefined ? {} : { measurementId: cfg.measurementId }),
    mode: cfg.mode,
    start: cfg.start,
    startCeilingMs: cfg.startCeilingMs,
    vitals: cfg.vitals,
    strict: cfg.strict,
    events: Object.fromEntries(Object.entries(cfg.events).map(([name, o]) => [name, { ...o }])),
    ...(cfg.serverContainerUrl === undefined ? {} : { serverContainerUrl: cfg.serverContainerUrl }),
    collectPath: cfg.server.collectPath,
    surfaces: { web: surface('web'), mini: surface('mini') },
  };
}

/** The settings of one surface. */
export function ga4PageSettings(settings: Ga4PublicSettings, surface: Ga4Surface): Ga4PageSettings {
  const { surfaces, ...rest } = settings;
  return { ...rest, ...surfaces[surface], surface };
}

/** The id of the page payload script that the `client` page renderer writes (`PAYLOAD_ID`). */
export const PAGE_PAYLOAD_ID = '__lw_page';

interface PayloadShape {
  mini?: boolean;
  base?: string;
  settings?: { parts?: Record<string, unknown> };
}

function isPublicSettings(value: unknown): value is Ga4PublicSettings {
  if (value === null || typeof value !== 'object') return false;
  const surfaces = (value as { surfaces?: unknown }).surfaces;
  return surfaces !== null && typeof surfaces === 'object' && GA4_SURFACES.every((s) => s in surfaces);
}

/**
 * The GA4 settings of the page that `doc` holds: the `ga4` part of the client settings in the
 * page payload, for the surface of the page (`mini` in a Mini App, else `web`). Undefined when
 * the page has no payload or the app has no GA4 config. A payload that is not JSON is undefined
 * too: the client module reports it, and a tracker never throws into the app.
 */
export function readGa4Settings(doc: Pick<Document, 'getElementById'> | undefined = globalThis.document): Ga4PageSettings | undefined {
  const text = doc?.getElementById(PAGE_PAYLOAD_ID)?.textContent;
  if (text === undefined || text === null || text === '') return undefined;
  let payload: PayloadShape;
  try {
    payload = JSON.parse(text) as PayloadShape;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const part = payload?.settings?.parts?.[GA4_SETTINGS_PART];
  if (!isPublicSettings(part)) return undefined;
  const page = ga4PageSettings(part, payload.mini === true ? 'mini' : 'web');
  return typeof payload.base === 'string' ? { ...page, base: payload.base } : page;
}
