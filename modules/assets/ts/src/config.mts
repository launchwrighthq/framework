import { z } from '@launchwrighthq/kernel';
import { setPathProblem } from './services/paths.mts';

/** A store name: lower case letters and digits. The env keys of the store use it in upper case. */
export const STORE_NAME = /^[a-z0-9]+$/;
/** A set name: lower case letters, digits and `-`. */
export const SET_NAME = /^[a-z0-9][a-z0-9-]*$/;
/** A key prefix: storage key segments joined by `/`, with no `/` at either end. */
const PREFIX = /^[A-Za-z0-9_=-][A-Za-z0-9._=-]*(\/[A-Za-z0-9_=-][A-Za-z0-9._=-]*)*$/;

const prefix = z.string().regex(PREFIX, 'must be storage key segments joined by "/", with no "/" at either end').optional();

// The options of each storage driver without its credentials. The driver checks its own options again.
const s3Store = z.strictObject({
  driver: z.literal('s3'),
  bucket: z.string().min(1),
  region: z.string().min(1).optional(),
  endpoint: z.url().optional(),
  forcePathStyle: z.boolean().optional(),
  partSize: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().optional(),
  prefix,
});
const localStore = z.strictObject({ driver: z.literal('local'), root: z.string().min(1), prefix });
const bunnyStore = z.strictObject({
  driver: z.literal('bunny'),
  zone: z.string().min(1),
  region: z.string().min(1).optional(),
  endpoint: z.url().optional(),
  timeoutMs: z.number().int().positive().optional(),
  prefix,
});
const fakeStore = z.strictObject({ driver: z.literal('fake'), prefix });

/** One store: a storage driver and its location. Only the credentials live in the env file. */
export const assetStore = z.discriminatedUnion('driver', [s3Store, localStore, bunnyStore, fakeStore]);
export type AssetStore = z.infer<typeof assetStore>;

const setPath = z.string().superRefine((path, ctx) => {
  const problem = setPathProblem(path);
  if (problem !== undefined) ctx.addIssue({ code: 'custom', message: problem });
});

/** One set: repository folder globs, the store that holds them, and the mode. */
export const assetSet = z.strictObject({
  paths: z.array(setPath).min(1),
  store: z.string().min(1),
  mode: z.enum(['mirror', 'locked']),
});
export type AssetSet = z.infer<typeof assetSet>;

/** Config section `assets`. */
export const assetsConfig = z
  .strictObject({
    stores: z.record(z.string().regex(STORE_NAME, 'a store name is lower case letters and digits'), assetStore).default({}),
    sets: z.record(z.string().regex(SET_NAME, 'a set name is lower case letters, digits and "-"'), assetSet).default({}),
  })
  .superRefine((cfg, ctx) => {
    const stores = Object.keys(cfg.stores);
    for (const [name, set] of Object.entries(cfg.sets)) {
      if (Object.hasOwn(cfg.stores, set.store)) continue;
      const known = stores.length === 0 ? 'no store is configured' : `stores: ${stores.join(', ')}`;
      ctx.addIssue({ code: 'custom', path: ['sets', name, 'store'], message: `names the unknown store "${set.store}"; ${known}` });
    }
  });
export type AssetsConfig = z.infer<typeof assetsConfig>;
