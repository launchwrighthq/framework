import { z } from '@launchwrighthq/kernel';
import { keyTemplatesSchema } from './services/keys.mts';

/** A route handler for `http.replace`: a function, or an object with a `handle()` function. */
const routeHandler = z.custom<unknown>(
  (v) => typeof v === 'function' || (typeof v === 'object' && v !== null && typeof (v as { handle?: unknown }).handle === 'function'),
  { message: 'must be a handler function or an object with a handle() function' },
);

/**
 * Config section `storage`. `drivers.<name>` holds the config of each driver; each driver
 * validates its own keys. `templates` follows `contracts/storage-keys.schema.json`.
 * `http` holds the limits of the `/_lw/storage` routes of the submodule `http`, and moves,
 * turns off or replaces them by route id (`storage.get`, `storage.put`).
 */
export const storageConfig = z.strictObject({
  default: z.string().min(1).default('local'),
  drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  templates: keyTemplatesSchema.default({}),
  http: z
    .strictObject({
      /** A byte count or a size such as `5gb`. */
      bodyLimit: z.union([z.number().int().positive(), z.string().min(1)]).default('5gb'),
      timeoutMs: z.number().int().positive().default(3_600_000),
      prefix: z.string().optional(),
      disable: z.array(z.string()).default([]),
      replace: z.record(z.string(), routeHandler).default({}),
    })
    .prefault({}),
});
export type StorageConfig = z.infer<typeof storageConfig>;
