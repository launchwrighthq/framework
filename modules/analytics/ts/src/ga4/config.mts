// Config section `analytics.ga4`: the tags, the mode, the loader and start of the tag, and the
// server transport. It imports zod only, so the browser part reads the same types.
import '@launchwrighthq/kernel/zod-mode';
import { z } from 'zod';
import { GA4_VIAS } from './services/catalogue.mts';

export const GA4_SURFACES = Object.freeze(['web', 'mini'] as const);
export type Ga4Surface = (typeof GA4_SURFACES)[number];
export const GA4_MODES = Object.freeze(['client', 'server', 'hybrid'] as const);
export type Ga4Mode = (typeof GA4_MODES)[number];
export const GA4_LOADERS = Object.freeze(['worker', 'main', 'off'] as const);
export type Ga4Loader = (typeof GA4_LOADERS)[number];
export const GA4_STARTS = Object.freeze(['consent', 'idle', 'signal'] as const);
export type Ga4Start = (typeof GA4_STARTS)[number];
export const GA4_TAG_KINDS = Object.freeze(['ga4', 'ads'] as const);
export type Ga4TagKind = (typeof GA4_TAG_KINDS)[number];

export const GA4_COLLECT_PATH = '/v1/analytics/collect';
export const GA4_ENDPOINT = 'https://www.google-analytics.com';
/** The tag name of the short form `analytics.ga4.measurementId`. */
export const GA4_DEFAULT_TAG = 'default';

const STREAM_ID = /^G-[A-Z0-9]+$/;
const ADS_ID = /^AW-[0-9]+$/;
const EVENT_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const eventName = z.string().regex(EVENT_NAME, 'must be a GA4 event name: a letter, then letters, digits and "_", 40 characters at most');
const path = z.string().regex(/^\/[^\s?#]*$/, 'must be a path that starts with "/", with no query and no fragment');

const campaign = z.strictObject({ source: z.string().min(1).optional(), medium: z.string().min(1).optional(), name: z.string().min(1).optional() });
export type Ga4Campaign = z.infer<typeof campaign>;

const loaders = z.enum(GA4_LOADERS);

export const ga4TagConfig = z.strictObject({
  measurementId: z.string().refine((id) => STREAM_ID.test(id) || ADS_ID.test(id), 'must be a GA4 stream id "G-..." or a Google Ads id "AW-..."'),
  surfaces: z
    .array(z.enum(GA4_SURFACES))
    .min(1)
    .refine((list) => new Set(list).size === list.length, 'must not name a surface twice')
    .default(['web', 'mini']),
  kind: z.enum(GA4_TAG_KINDS).default('ga4'),
  /** The Measurement Protocol secret of the stream. A `ga4` tag without one gets no server send. */
  apiSecret: z.string().min(1).optional(),
  loader: loaders.optional(),
  campaign: campaign.optional(),
  /** The events that go to this tag only. Absent: every event. */
  events: z.array(eventName).min(1).optional(),
});
export type Ga4TagConfig = z.infer<typeof ga4TagConfig>;

const TAG_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

/**
 * The schema of `analytics.ga4`. `measurementId` is the short form of one tag named `default`
 * on every surface. `validate` absent: the server validates when the env is `local` or `test`.
 */
export const ga4Config = z
  .strictObject({
    measurementId: z.string().regex(STREAM_ID, 'must be a GA4 stream id "G-..."').optional(),
    tags: z.record(z.string().regex(TAG_NAME, 'must be a tag name: a letter, then letters, digits, "_" or "-"'), ga4TagConfig).optional(),
    mode: z.enum(GA4_MODES).default('hybrid'),
    loader: z.strictObject({ web: loaders.default('worker'), mini: loaders.default('main') }).prefault({}),
    start: z.enum(GA4_STARTS).default('idle'),
    startCeilingMs: z.number().int().positive().default(8_000),
    vitals: z.boolean().default(false),
    strict: z.boolean().default(false),
    events: z.record(eventName, z.strictObject({ via: z.enum(GA4_VIAS).optional() })).default({}),
    consentDefault: z.enum(['denied', 'granted']).default('denied'),
    allowEval: z.boolean().default(false),
    serverContainerUrl: z.url({ protocol: /^https$/ }).optional(),
    validate: z.boolean().optional(),
    timeoutMs: z.number().int().positive().default(5_000),
    endpoint: z.url({ protocol: /^https$/ }).default(GA4_ENDPOINT),
    default: z.string().min(1).default('fake'),
    drivers: z.record(z.string(), z.record(z.string(), z.unknown())).prefault({}),
    server: z
      .strictObject({
        collectPath: path.default(GA4_COLLECT_PATH),
        ratePerMinute: z.number().int().positive().default(120),
      })
      .prefault({}),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.measurementId !== undefined && cfg.tags !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['tags'], message: 'analytics.ga4.tags: set measurementId or tags, not both' });
    }
    for (const [name, tag] of Object.entries(cfg.tags ?? {})) {
      const want = STREAM_ID.test(tag.measurementId) ? 'ga4' : 'ads';
      if (tag.kind !== want) ctx.addIssue({ code: 'custom', path: ['tags', name, 'kind'], message: `must be "${want}" for measurement id ${tag.measurementId}` });
    }
    for (const surface of GA4_SURFACES) {
      const picked = Object.entries(cfg.tags ?? {}).filter(([, t]) => t.surfaces.includes(surface) && t.loader !== undefined);
      const other = picked.find(([, t]) => t.loader !== picked[0]?.[1].loader);
      if (other !== undefined && picked[0] !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['tags', other[0], 'loader'],
          message: `analytics.ga4.loader: tags ${picked[0][0]} and ${other[0]} of surface ${surface} pick loaders ${String(picked[0][1].loader)} and ${String(other[1].loader)}; a page loads gtag.js once, so one surface has one loader`,
        });
      }
    }
  });
export type Ga4Config = z.infer<typeof ga4Config>;

/** One resolved tag: its name and config, with the defaults applied. */
export interface Ga4Tag extends Ga4TagConfig {
  name: string;
}

/** The tags of the config in their config order. The short form gives one `default` tag on every surface. */
export function ga4Tags(cfg: Pick<Ga4Config, 'measurementId' | 'tags'>): Ga4Tag[] {
  if (cfg.measurementId !== undefined) return [{ name: GA4_DEFAULT_TAG, measurementId: cfg.measurementId, surfaces: [...GA4_SURFACES], kind: 'ga4' }];
  return Object.entries(cfg.tags ?? {}).map(([name, tag]) => ({ ...tag, name }));
}

/** The loader of a surface: the loader that its tags set, else `analytics.ga4.loader.<surface>`. */
export function ga4SurfaceLoader(cfg: Pick<Ga4Config, 'measurementId' | 'tags' | 'loader'>, surface: Ga4Surface): Ga4Loader {
  const own = ga4Tags(cfg).find((t) => t.surfaces.includes(surface) && t.loader !== undefined);
  return own?.loader ?? cfg.loader[surface];
}
