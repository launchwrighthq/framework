import { z } from '@launchwrighthq/kernel';

export const alphaConfig = z.object({
  default: z.string().default('fake'),
  drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  store: z.object({ ttlMs: z.number().int().positive().default(1_000) }).prefault({}),
});
